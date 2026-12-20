import { buildExpense, type SplitSpec } from '@settlekar/money';
import { z } from 'zod';
import { ApiError, fromDbError } from './errors.js';

/**
 * The write path. Every money-affecting change goes: client → command (here) → rpc_* function.
 *
 * - Input is validated with zod. Amounts are strings of paise ("12345"), never JS numbers.
 * - Shares are RECOMPUTED here from the raw split input with @settlekar/money. Whatever the
 *   client previewed is ignored; the database then re-checks the sums at commit.
 * - The `actor` is the authenticated user id. In the Edge Function it comes from the verified
 *   JWT; in the local backend from the local session. It is never taken from the input.
 */

/** Calls an rpc_* function with named arguments, as the server (service_role). */
export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;
export interface CommandContext {
  actor: string;
  rpc: Rpc;
}

// ---------------------------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------------------------

const uuid = z.uuid();
const paise = z.string().regex(/^\d{1,15}$/, 'Amount must be whole paise').transform((s) => BigInt(s));
const positivePaise = paise.refine((v) => v > 0n, 'Amount must be greater than zero');
const signedPaise = z.string().regex(/^-?\d{1,15}$/, 'Amount must be whole paise').transform((s) => BigInt(s)).refine((v) => v !== 0n, 'Amount cannot be zero');
const weight = z.string().regex(/^\d{1,6}$/).transform((s) => BigInt(s));
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional();

export const CATEGORIES = ['food', 'transport', 'shopping', 'entertainment', 'education', 'stay', 'other'] as const;
export const PAYMENT_METHODS = ['cash', 'upi', 'card', 'netbanking', 'other'] as const;
export const SPACE_TYPES = ['friends', 'trip', 'outing', 'hostel', 'project', 'custom'] as const;

const splitSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('equal'), participants: z.array(uuid).min(1) }),
  z.object({ method: z.literal('exact'), amounts: z.array(z.object({ memberId: uuid, amount: paise })).min(1) }),
  z.object({ method: z.literal('percent'), bps: z.array(z.object({ memberId: uuid, bps: weight })).min(1) }),
  z.object({ method: z.literal('shares'), weights: z.array(z.object({ memberId: uuid, weight })).min(1) }),
  z.object({
    method: z.literal('items'),
    items: z.array(z.object({
      id: z.string().min(1).max(64),
      name: text(120),
      amount: positivePaise,
      assignees: z.array(z.object({ memberId: uuid, weight })).min(1, 'Pick who had this item'),
    })).min(1).max(100),
    // Equal or proportional only for now: custom per-person charge amounts aren't stored, so an
    // expense using them couldn't be edited faithfully later.
    charges: z.array(z.object({
      id: z.string().min(1).max(64),
      kind: z.enum(['tax', 'tip', 'service', 'delivery', 'discount', 'other']),
      amount: signedPaise,
      allocation: z.enum(['equal', 'proportional']),
    })).max(10).default([]),
  }),
]);

const isoDate = z.iso.date();
const tripSchema = z.object({
  destination: optionalText(120),
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  budget: paise.optional(),
}).refine((t) => !t.startDate || !t.endDate || t.endDate >= t.startDate, { message: 'The trip can’t end before it starts', path: ['endDate'] });

const tripPayload = (t: z.output<typeof tripSchema>) => ({
  ...(t.destination !== undefined ? { destination: t.destination || null } : {}),
  ...(t.startDate !== undefined ? { start_date: t.startDate } : {}),
  ...(t.endDate !== undefined ? { end_date: t.endDate } : {}),
  ...(t.budget !== undefined ? { budget_minor: t.budget.toString() } : {}),
});

const expenseFields = {
  title: text(120),
  description: optionalText(1000),
  category: z.enum(CATEGORIES).default('other'),
  amount: positivePaise,
  occurredAt: z.iso.datetime({ offset: true }),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  payers: z.array(z.object({ memberId: uuid, amount: positivePaise })).min(1),
  split: splitSchema,
  /** The expense's client_request_id: seeds rounding tie-breaks identically on client and server. */
  seed: z.string().min(1).max(100),
};

export const schemas = {
  createSpace: z.object({
    type: z.enum(SPACE_TYPES).default('friends'),
    name: text(80),
    description: optionalText(500),
    currency: z.string().regex(/^[A-Z]{3}$/).default('INR'),
    placeholders: z.array(text(60)).max(30).default([]),
    trip: tripSchema.optional(),
  }),
  updateSpace: z.object({ spaceId: uuid, name: text(80).optional(), description: optionalText(500), trip: tripSchema.optional() }),
  addPlaceholder: z.object({ spaceId: uuid, displayName: text(60) }),
  createInvitation: z.object({
    spaceId: uuid,
    claimMemberId: uuid.optional(),
    maxUses: z.number().int().min(1).max(100).optional(),
    expiresInDays: z.number().int().min(1).max(30).optional(),
  }),
  revokeInvitation: z.object({ invitationId: uuid }),
  joinSpace: z.object({ secret: z.string().trim().min(6).max(200) }),
  removeMember: z.object({ spaceId: uuid, memberId: uuid }),
  leaveSpace: z.object({ spaceId: uuid }),
  createExpense: z.object({ spaceId: uuid, clientRequestId: uuid, ...expenseFields }),
  updateExpense: z.object({ expenseId: uuid, expectedRevision: z.number().int().min(1), reason: optionalText(300), ...expenseFields }),
  voidExpense: z.object({ expenseId: uuid, expectedRevision: z.number().int().min(1), reason: text(300) }),
  restoreExpense: z.object({ expenseId: uuid, expectedRevision: z.number().int().min(1) }),
  recordSettlement: z.object({
    spaceId: uuid,
    clientRequestId: uuid,
    fromMemberId: uuid,
    toMemberId: uuid,
    amount: positivePaise,
    method: z.enum(PAYMENT_METHODS).optional(),
    note: optionalText(500),
  }).refine((v) => v.fromMemberId !== v.toMemberId, { message: 'Pick two different people', path: ['toMemberId'] }),
  respondSettlement: z.object({ settlementId: uuid, response: z.enum(['confirm', 'dispute']), note: optionalText(500) }),
  cancelSettlement: z.object({ settlementId: uuid, note: optionalText(500) }),
  resolveSettlement: z.object({ settlementId: uuid, outcome: z.enum(['confirmed', 'cancelled']), note: text(500) }),
};

export type CommandName = keyof typeof schemas;
export type CommandInput<N extends CommandName> = z.input<(typeof schemas)[N]>;

// ---------------------------------------------------------------------------------------------
// Expense payloads
// ---------------------------------------------------------------------------------------------

type ExpenseFields = z.output<z.ZodObject<typeof expenseFields>>;

/** Recompute shares on the server and turn them into the rpc payload. */
function expensePayload(v: ExpenseFields) {
  const built = buildExpense({
    total: v.amount,
    payers: v.payers.map((p) => ({ memberId: p.memberId, amount: p.amount })),
    split: v.split as SplitSpec,
    seed: v.seed,
  });
  if (!built.ok) throw new ApiError('split_invalid', 400, built.errors[0]?.message ?? 'Split is invalid', built.errors);
  const s = (x: bigint) => x.toString();
  const items = v.split.method === 'items'
    ? {
        items: v.split.items.map((it, position) => ({
          name: it.name,
          amount_minor: s(it.amount),
          position,
          assignees: it.assignees.map((a) => ({ member_id: a.memberId, weight: Number(a.weight) })),
        })),
        charges: v.split.charges.map((c) => ({ kind: c.kind, amount_minor: s(c.amount), allocation: c.allocation })),
      }
    : {};
  return {
    ...items,
    title: v.title,
    description: v.description ?? null,
    category: v.category,
    amount_minor: s(v.amount),
    split_method: v.split.method,
    occurred_at: v.occurredAt,
    payment_method: v.paymentMethod ?? null,
    payers: built.value.payers.map((p) => ({ member_id: p.memberId, paid_minor: s(p.amount) })),
    participants: built.value.participants.map((p) => ({
      member_id: p.memberId,
      share_minor: s(p.share),
      split_input: p.splitInput === null ? null : s(p.splitInput),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------------------------

type Handlers = { [N in CommandName]: (v: z.output<(typeof schemas)[N]>, ctx: CommandContext) => Promise<unknown> };

const handlers: Handlers = {
  createSpace: (v, { actor, rpc }) =>
    rpc('rpc_create_space', {
      p_actor: actor,
      p: {
        type: v.type, name: v.name, description: v.description ?? null, base_currency: v.currency, placeholders: v.placeholders,
        ...(v.trip ? { trip: tripPayload(v.trip) } : {}),
      },
    }),
  updateSpace: (v, { actor, rpc }) =>
    rpc('rpc_update_space', {
      p_actor: actor,
      p_space: v.spaceId,
      p: {
        ...(v.name ? { name: v.name } : {}),
        ...(v.description !== undefined ? { description: v.description } : {}),
        ...(v.trip ? { trip: tripPayload(v.trip) } : {}),
      },
    }),
  addPlaceholder: (v, { actor, rpc }) => rpc('rpc_add_placeholder', { p_actor: actor, p_space: v.spaceId, p_display_name: v.displayName }),
  createInvitation: (v, { actor, rpc }) =>
    rpc('rpc_create_invitation', {
      p_actor: actor,
      p_space: v.spaceId,
      p: { claim_member_id: v.claimMemberId ?? null, max_uses: v.maxUses ?? null, expires_in_days: v.expiresInDays ?? null },
    }),
  revokeInvitation: (v, { actor, rpc }) => rpc('rpc_revoke_invitation', { p_actor: actor, p_invitation: v.invitationId }),
  joinSpace: (v, { actor, rpc }) => rpc('rpc_join_space', { p_actor: actor, p_secret: v.secret }),
  removeMember: (v, { actor, rpc }) => rpc('rpc_remove_member', { p_actor: actor, p_space: v.spaceId, p_member: v.memberId }),
  leaveSpace: (v, { actor, rpc }) => rpc('rpc_leave_space', { p_actor: actor, p_space: v.spaceId }),

  createExpense: (v, { actor, rpc }) =>
    rpc('rpc_create_expense', { p_actor: actor, p_space: v.spaceId, p: { client_request_id: v.clientRequestId, ...expensePayload(v) } }),
  updateExpense: (v, { actor, rpc }) =>
    rpc('rpc_update_expense', {
      p_actor: actor,
      p_expense: v.expenseId,
      p_expected_revision: v.expectedRevision,
      p: expensePayload(v),
      p_reason: v.reason ?? null,
    }),
  voidExpense: (v, { actor, rpc }) =>
    rpc('rpc_void_expense', { p_actor: actor, p_expense: v.expenseId, p_expected_revision: v.expectedRevision, p_reason: v.reason }),
  restoreExpense: (v, { actor, rpc }) =>
    rpc('rpc_restore_expense', { p_actor: actor, p_expense: v.expenseId, p_expected_revision: v.expectedRevision }),

  recordSettlement: (v, { actor, rpc }) =>
    rpc('rpc_record_settlement', {
      p_actor: actor,
      p_space: v.spaceId,
      p: {
        client_request_id: v.clientRequestId,
        from_member: v.fromMemberId,
        to_member: v.toMemberId,
        amount_minor: v.amount.toString(),
        method: v.method ?? null,
        note: v.note ?? null,
      },
    }),
  respondSettlement: (v, { actor, rpc }) =>
    rpc('rpc_respond_settlement', { p_actor: actor, p_settlement: v.settlementId, p_response: v.response, p_note: v.note ?? null }),
  cancelSettlement: (v, { actor, rpc }) => rpc('rpc_cancel_settlement', { p_actor: actor, p_settlement: v.settlementId, p_note: v.note ?? null }),
  resolveSettlement: (v, { actor, rpc }) =>
    rpc('rpc_resolve_settlement', { p_actor: actor, p_settlement: v.settlementId, p_outcome: v.outcome, p_note: v.note }),
};

export const COMMAND_NAMES = Object.keys(schemas) as CommandName[];

/** Validate, then run. Always throws ApiError on failure. */
export async function runCommand(name: string, input: unknown, ctx: CommandContext): Promise<unknown> {
  if (!(name in schemas)) throw new ApiError('unknown_command', 404, `Unknown command ${name}`);
  if (!ctx.actor) throw new ApiError('not_authenticated', 401);
  const parsed = schemas[name as CommandName].safeParse(input);
  if (!parsed.success) {
    throw new ApiError('invalid_input', 400, parsed.error.issues[0]?.message ?? 'Invalid input',
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  try {
    return await (handlers[name as CommandName] as (v: unknown, c: CommandContext) => Promise<unknown>)(parsed.data, ctx);
  } catch (e) {
    throw fromDbError(e);
  }
}
