/**
 * The shared command layer (@settlekar/api) run against the real migrations, exactly as the
 * Edge Function and the local backend run it: commands as service_role, reads as the user.
 */
import { ApiError, decodeMoney, namedCall, runCommand, type CommandContext, type Reads, type ReadName } from '@settlekar/api';
import { computeShares } from '@settlekar/money';
import { beforeAll, describe, expect, it } from 'vitest';
import { TestDb, service, user } from './support/db.js';

let db: TestDb;
let alice: string, bob: string;

const ctx = (actor: string): CommandContext => ({
  actor,
  rpc: async (fn, args) => {
    const { sql, params } = namedCall(fn, args);
    return (await db.one<{ r: unknown }>(service, sql, params)).r;
  },
});
const read = async <N extends ReadName>(who: string, fn: N, args: Reads[N]['args']): Promise<Reads[N]['result']> => {
  const { sql, params } = namedCall(fn, args as Record<string, unknown>);
  return decodeMoney((await db.one<{ r: unknown }>(user(who), sql, params)).r);
};
const run = (actor: string, name: string, input: unknown) => runCommand(name, input, ctx(actor));
const fails = async (p: Promise<unknown>, code: string) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(ApiError);
  expect((e as ApiError).code).toBe(code);
  return e as ApiError;
};

let space: string, mAlice: string, mBob: string, mCharlie: string;

beforeAll(async () => {
  db = await TestDb.create();
  alice = await db.createUser('Alice');
  bob = await db.createUser('Bob');
  space = (await run(alice, 'createSpace', { name: 'Goa trip', type: 'trip', placeholders: ['Charlie'] })) as string;
  const inv = (await run(alice, 'createInvitation', { spaceId: space })) as { code: string };
  await run(bob, 'joinSpace', { secret: inv.code });
  const detail = (await read(alice, 'api_space', { p_space: space }))!;
  const byName = Object.fromEntries(detail.members.map((m) => [m.display_name, m.id]));
  [mAlice, mBob, mCharlie] = [byName.Alice!, byName.Bob!, byName.Charlie!];
});

describe('commands', () => {
  it('rejects bad input before touching the database', async () => {
    const e = await fails(run(alice, 'createSpace', { name: '' }), 'invalid_input');
    expect(e.status).toBe(400);
    await fails(run(alice, 'nope', {}), 'unknown_command');
    await fails(runCommand('createSpace', { name: 'x' }, { ...ctx(alice), actor: '' }), 'not_authenticated');
  });

  it('amounts must be paise strings, never JS numbers', async () => {
    await fails(run(alice, 'createExpense', {
      spaceId: space, clientRequestId: crypto.randomUUID(), seed: 's', title: 'x', amount: 100.5,
      occurredAt: new Date().toISOString(), payers: [{ memberId: mAlice, amount: '100' }],
      split: { method: 'equal', participants: [mAlice] },
    }), 'invalid_input');
  });

  it('the server recomputes shares, so the stored split matches the money package exactly', async () => {
    const crid = crypto.randomUUID();
    const id = (await run(alice, 'createExpense', {
      spaceId: space, clientRequestId: crid, seed: crid, title: 'Dinner', category: 'food', amount: '100000',
      occurredAt: new Date().toISOString(), payers: [{ memberId: mAlice, amount: '100000' }],
      split: { method: 'equal', participants: [mAlice, mBob, mCharlie] },
    })) as string;
    const exp = (await read(bob, 'api_expense', { p_expense: id }))!;
    const expected = computeShares(100000n, { method: 'equal', participants: [mAlice, mBob, mCharlie] }, crid);
    if (!expected.ok) throw new Error('bad test');
    const stored = Object.fromEntries(exp.participants.map((p) => [p.member_id, p.amount_minor]));
    expect(stored).toEqual(Object.fromEntries(expected.value.map((s) => [s.memberId, s.share])));
    expect(exp.client_request_id).toBe(crid);
  });

  it('a split that does not add up is a 400 with the money engine’s reason', async () => {
    const e = await fails(run(alice, 'createExpense', {
      spaceId: space, clientRequestId: crypto.randomUUID(), seed: 's', title: 'Bad', amount: '1000',
      occurredAt: new Date().toISOString(), payers: [{ memberId: mAlice, amount: '1000' }],
      split: { method: 'percent', bps: [{ memberId: mAlice, bps: '5000' }, { memberId: mBob, bps: '4000' }] },
    }), 'split_invalid');
    expect(e.message).toContain('100%');
  });

  it('database rules surface as typed errors (non-member, stale revision)', async () => {
    const outsider = await db.createUser('Outsider');
    const e = await fails(run(outsider, 'leaveSpace', { spaceId: space }), 'not_a_member');
    expect(e.status).toBe(403);

    const crid = crypto.randomUUID();
    const id = (await run(bob, 'createExpense', {
      spaceId: space, clientRequestId: crid, seed: crid, title: 'Cab', amount: '60000', category: 'transport',
      occurredAt: new Date().toISOString(), payers: [{ memberId: mBob, amount: '60000' }],
      split: { method: 'shares', weights: [{ memberId: mAlice, weight: '1' }, { memberId: mBob, weight: '2' }] },
    })) as string;
    const edit = {
      expenseId: id, seed: crid, title: 'Cab to airport', amount: '60000', category: 'transport',
      occurredAt: new Date().toISOString(), payers: [{ memberId: mBob, amount: '60000' }],
      split: { method: 'shares', weights: [{ memberId: mAlice, weight: '1' }, { memberId: mBob, weight: '2' }] },
    };
    expect(await run(bob, 'updateExpense', { ...edit, expectedRevision: 1 })).toBe(2);
    const conflict = await fails(run(alice, 'updateExpense', { ...edit, expectedRevision: 1 }), 'revision_conflict');
    expect(conflict.status).toBe(409);
    expect(conflict.detail).toBe('2');
  });

  it('settlement round trip: record, confirm, balances move', async () => {
    const before = (await read(alice, 'api_space', { p_space: space }))!.members.find((m) => m.id === mBob)!.balance_minor;
    const sid = (await run(bob, 'recordSettlement', {
      spaceId: space, clientRequestId: crypto.randomUUID(), fromMemberId: mBob, toMemberId: mAlice, amount: '10000', method: 'upi',
    })) as string;
    await fails(run(bob, 'respondSettlement', { settlementId: sid, response: 'confirm' }), 'not_counterparty');
    expect(await run(alice, 'respondSettlement', { settlementId: sid, response: 'confirm' })).toBe('confirmed');
    const after = (await read(alice, 'api_space', { p_space: space }))!.members.find((m) => m.id === mBob)!.balance_minor;
    expect(after - before).toBe(10000n);
    expect(typeof after).toBe('bigint');
  });

  it('the feed interleaves expenses and settlements, newest first, with bigint money', async () => {
    const feed = await read(bob, 'api_space_feed', { p_space: space });
    expect(feed.map((f) => f.kind)).toContain('settlement');
    expect(feed.map((f) => f.kind)).toContain('expense');
    expect(typeof feed[0]!.amount_minor).toBe('bigint');
    const times = feed.map((f) => Date.parse(f.occurred_at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });
});

describe('items and trips through the command layer', () => {
  it('an item-wise split with proportional tax is recomputed on the server and stored with its items', async () => {
    const crid = crypto.randomUUID();
    const id = (await run(alice, 'createExpense', {
      spaceId: space, clientRequestId: crid, seed: crid, title: 'Thalis', category: 'food', amount: '105000',
      occurredAt: new Date().toISOString(), payers: [{ memberId: mAlice, amount: '105000' }],
      split: {
        method: 'items',
        items: [
          { id: 'a', name: 'Veg thali', amount: '60000', assignees: [{ memberId: mAlice, weight: '1' }] },
          { id: 'b', name: 'Juice', amount: '40000', assignees: [{ memberId: mBob, weight: '1' }, { memberId: mCharlie, weight: '1' }] },
        ],
        charges: [{ id: 'gst', kind: 'tax', amount: '5000', allocation: 'proportional' }],
      },
    })) as string;
    const e = (await read(bob, 'api_expense', { p_expense: id }))!;
    const shares = Object.fromEntries(e.participants.map((p) => [p.member_id, p.amount_minor]));
    // Alice: 600 + 5% tax share 30 = 630. Bob and Charlie: 200 + 10 each = 210.
    expect(shares).toEqual({ [mAlice]: 63000n, [mBob]: 21000n, [mCharlie]: 21000n });
    expect(e.split_method).toBe('items');
  });

  it('item totals that don’t match the amount are rejected before the database', async () => {
    await fails(run(alice, 'createExpense', {
      spaceId: space, clientRequestId: crypto.randomUUID(), seed: 's', title: 'Bad', amount: '1000',
      occurredAt: new Date().toISOString(), payers: [{ memberId: mAlice, amount: '1000' }],
      split: { method: 'items', items: [{ id: 'a', name: 'x', amount: '900', assignees: [{ memberId: mAlice, weight: '1' }] }], charges: [] },
    }), 'split_invalid');
  });

  it('trip details are set on create and edited later', async () => {
    const t = (await run(alice, 'createSpace', { type: 'trip', name: 'Manali', trip: { destination: 'Manali', startDate: '2027-05-01', endDate: '2027-05-06', budget: '3000000' } })) as string;
    await run(alice, 'updateSpace', { spaceId: t, trip: { budget: '3500000' } });
    const d = (await read(alice, 'api_space', { p_space: t }))!;
    expect(d.trip).toMatchObject({ destination: 'Manali', budget_minor: 3500000n, start_date: '2027-05-01' });
    await fails(run(alice, 'updateSpace', { spaceId: t, trip: { startDate: '2027-05-06', endDate: '2027-05-01' } }), 'invalid_input');
  });
});

describe('namedCall', () => {
  it('refuses anything that is not a plain identifier', () => {
    expect(() => namedCall('rpc_x; drop table', {})).toThrow();
    expect(() => namedCall('rpc_x', { 'p_a => 1); --': 1 })).toThrow();
    expect(namedCall('rpc_x', { p_a: 'v', p_b: { k: 1 }, p_c: undefined })).toEqual({
      sql: 'select public.rpc_x(p_a => $1, p_b => $2::jsonb) as r',
      params: ['v', '{"k":1}'],
    });
  });
});
