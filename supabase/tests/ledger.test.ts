import { buildExpense, computeBalances, suggestSettlements } from '@settlekar/money';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadGolden } from '../../packages/money/test/golden.js';
import { TestDb, crid, rejects, superuser } from './support/db.js';

let db: TestDb;
let vismay: string, friendA: string, friendB: string;
let space: string;
let mV: string, mA: string, mB: string, mC: string; // C is a placeholder

const s = (x: bigint) => x.toString();

/** The ₹800 lunch: Vismay paid 500, A paid 300, four share equally. */
const lunchPayload = (requestId = crid()) => ({
  client_request_id: requestId,
  title: 'Lunch',
  category: 'food',
  amount_minor: '80000',
  split_method: 'equal',
  occurred_at: '2026-12-19T07:30:00Z',
  payers: [{ member_id: mV, paid_minor: '50000' }, { member_id: mA, paid_minor: '30000' }],
  participants: [mV, mA, mB, mC].map((m) => ({ member_id: m, share_minor: '20000' })),
});

beforeAll(async () => {
  db = await TestDb.create();
  vismay = await db.createUser('Vismay');
  friendA = await db.createUser('Friend A');
  friendB = await db.createUser('Friend B');
  space = await db.rpc<string>('rpc_create_space', [vismay, { type: 'friends', name: 'Hostel gang', placeholders: ['Friend C'] }]);
  // Join flow is Phase 3; for now add members directly as the owner of the data.
  await db.tx(`insert into public.space_members (space_id, user_id, display_name) values
    ('${space}', '${friendA}', 'Friend A'), ('${space}', '${friendB}', 'Friend B')`);
  [mV, mA, mB, mC] = (await Promise.all(['Vismay', 'Friend A', 'Friend B', 'Friend C'].map((n) => db.memberId(space, n)))) as [string, string, string, string];
});

describe('creating spaces', () => {
  it('owner and placeholder exist; the profile came from the auth trigger', async () => {
    const rows = await db.q<{ display_name: string; role: string; user_id: string | null }>(superuser,
      `select display_name, role, user_id from public.space_members where space_id = $1 order by joined_at, display_name`, [space]);
    expect(rows.find((r) => r.display_name === 'Vismay')).toMatchObject({ role: 'owner', user_id: vismay });
    expect(rows.find((r) => r.display_name === 'Friend C')).toMatchObject({ role: 'member', user_id: null });
  });
  it('currency is fixed at creation', async () => {
    await rejects(db.q(superuser, `update public.spaces set base_currency = 'USD' where id = $1`, [space]), 'currency_immutable');
  });
  it('trip details only on trip spaces', async () => {
    await rejects(db.rpc('rpc_create_space', [vismay, { type: 'friends', name: 'x', trip: { destination: 'Goa' } }]), 'trip_details_need_trip_space');
    const trip = await db.rpc<string>('rpc_create_space', [vismay, { type: 'trip', name: 'Goa', trip: { destination: 'Goa', start_date: '2027-01-02', end_date: '2027-01-05', budget_minor: '2000000' } }]);
    expect((await db.one<{ destination: string }>(superuser, `select destination from public.trip_details where space_id = $1`, [trip])).destination).toBe('Goa');
  });
});

describe('expenses', () => {
  it('multi-payer worked example: +300 / +100 / −200 / −200, summing to zero', async () => {
    await db.rpc('rpc_create_expense', [vismay, space, lunchPayload()]);
    expect(await db.balances(space)).toEqual({ Vismay: 30000n, 'Friend A': 10000n, 'Friend B': -20000n, 'Friend C': -20000n });
    expect(await db.q(superuser, `select * from public.space_balance_violations`)).toEqual([]);
  });

  it('is idempotent: a retry with the same client_request_id returns the original row', async () => {
    const id = crid();
    const first = await db.rpc<string>('rpc_create_expense', [vismay, space, { ...lunchPayload(id), title: 'Chai' }]);
    const again = await db.rpc<string>('rpc_create_expense', [vismay, space, { ...lunchPayload(id), title: 'Chai' }]);
    expect(again).toBe(first);
    expect((await db.one<{ n: number }>(superuser, `select count(*)::int as n from public.expenses where title = 'Chai'`)).n).toBe(1);
    await db.rpc('rpc_void_expense', [vismay, first, 1, 'test cleanup']);
  });

  it('rejects shares that do not add up, and writes nothing', async () => {
    const p = lunchPayload();
    p.participants[0]!.share_minor = '19999';
    await rejects(db.rpc('rpc_create_expense', [vismay, space, p]), 'expense_shares_mismatch');
    expect((await db.one<{ n: number }>(superuser, `select count(*)::int as n from public.expenses where client_request_id = $1`, [p.client_request_id])).n).toBe(0);
  });

  it('rejects payers that do not add up', async () => {
    const p = lunchPayload();
    p.payers[1]!.paid_minor = '1';
    await rejects(db.rpc('rpc_create_expense', [vismay, space, p]), 'expense_payers_mismatch');
  });

  it('the invariant holds even for a superuser writing rows by hand', async () => {
    await rejects(db.tx(`insert into public.expenses (space_id, title, amount_minor, currency, split_method, occurred_at, client_request_id)
                         values ('${space}', 'sneaky', 100, 'INR', 'equal', now(), gen_random_uuid())`),
      'expense_needs_payer_and_participant');
  });

  it('rejects members from another space', async () => {
    const other = await db.rpc<string>('rpc_create_space', [friendB, { name: 'Elsewhere', placeholders: ['Stranger'] }]);
    const stranger = await db.memberId(other, 'Stranger');
    const p = lunchPayload();
    p.participants[3] = { member_id: stranger, share_minor: '20000' };
    await rejects(db.rpc('rpc_create_expense', [vismay, space, p]), 'member_not_in_space');
  });

  it('rejects a currency that is not the space’s', async () => {
    await rejects(db.rpc('rpc_create_expense', [vismay, space, { ...lunchPayload(), currency: 'USD' }]), 'currency_mismatch');
  });

  it('non-members cannot write', async () => {
    const outsider = await db.createUser('Outsider');
    await rejects(db.rpc('rpc_create_expense', [outsider, space, lunchPayload()]), 'not_a_member');
    await rejects(db.rpc('rpc_create_expense', [null, space, lunchPayload()]), 'not_authenticated');
  });

  it('edits use optimistic locking and keep a revision', async () => {
    const id = await db.rpc<string>('rpc_create_expense', [vismay, space, { ...lunchPayload(), title: 'Dinner' }]);
    const before = await db.balances(space);
    const edited = {
      ...lunchPayload(), title: 'Dinner (fixed)', amount_minor: '40000', split_method: 'exact',
      payers: [{ member_id: mA, paid_minor: '40000' }],
      participants: [{ member_id: mV, share_minor: '40000', split_input: '40000' }],
    };
    expect(await db.rpc('rpc_update_expense', [friendA, id, 1, edited, 'wrong amount'])).toBe(2);
    await rejects(db.rpc('rpc_update_expense', [vismay, id, 1, edited, null]), 'revision_conflict');

    const revs = await db.q<{ revision: number; title: string }>(superuser,
      `select revision, snapshot ->> 'title' as title from public.expense_revisions where expense_id = $1`, [id]);
    expect(revs).toEqual([{ revision: 1, title: 'Dinner' }]);

    const after = await db.balances(space);
    expect(after.Vismay).toBe(before.Vismay! - 30000n - 40000n); // lost +300 as payer, now owes 400
    expect(await db.q(superuser, `select * from public.space_balance_violations`)).toEqual([]);
    await db.rpc('rpc_void_expense', [vismay, id, 2, 'test cleanup']);
  });

  it('only the creator, a payer or an admin may edit', async () => {
    const id = await db.rpc<string>('rpc_create_expense', [friendA, space, { ...lunchPayload(), payers: [{ member_id: mA, paid_minor: '80000' }] }]);
    await rejects(db.rpc('rpc_void_expense', [friendB, id, 1, 'nope']), 'not_allowed');
    await db.rpc('rpc_void_expense', [vismay, id, 1, 'admin can']); // owner
  });

  it('void removes it from balances; restore brings it back', async () => {
    const before = await db.balances(space);
    const id = await db.rpc<string>('rpc_create_expense', [vismay, space, lunchPayload()]);
    await rejects(db.rpc('rpc_void_expense', [vismay, id, 1, '  ']), 'void_reason_required');
    await db.rpc('rpc_void_expense', [vismay, id, 1, 'duplicate']);
    expect(await db.balances(space)).toEqual(before);
    await db.rpc('rpc_restore_expense', [vismay, id, 2]);
    expect((await db.balances(space)).Vismay).toBe(before.Vismay! + 30000n);
    await db.rpc('rpc_void_expense', [vismay, id, 3, 'cleanup']);
  });

  it('refunds reverse proportionally and cannot exceed what is left', async () => {
    const before = await db.balances(space);
    const orig = await db.rpc<string>('rpc_create_expense', [vismay, space, lunchPayload()]);
    const refund = (amount: string, payers: [string, string][], parts: [string, string][]) => ({
      client_request_id: crid(), kind: 'refund', refund_of: orig, title: 'Refund', amount_minor: amount, split_method: 'exact',
      payers: payers.map(([member_id, paid_minor]) => ({ member_id, paid_minor })),
      participants: parts.map(([member_id, share_minor]) => ({ member_id, share_minor })),
    });
    await db.rpc('rpc_create_expense', [vismay, space, refund('40000', [[mV, '25000'], [mA, '15000']], [[mV, '10000'], [mA, '10000'], [mB, '10000'], [mC, '10000']])]);
    expect((await db.balances(space)).Vismay).toBe(before.Vismay! + 15000n);
    await rejects(db.rpc('rpc_create_expense', [vismay, space, refund('40001', [[mV, '40001']], [[mV, '40001']])]), 'refund_exceeds_remaining');
    await rejects(db.rpc('rpc_void_expense', [vismay, orig, 1, 'x']), 'has_active_refunds');
  });

  it('every write is audited, and the audit log is append-only even for a superuser', async () => {
    const n = (await db.one<{ n: number }>(superuser, `select count(*)::int as n from public.audit_logs where space_id = $1`, [space])).n;
    expect(n).toBeGreaterThan(5);
    await rejects(db.q(superuser, `update public.audit_logs set action = 'x'`), 'audit_log_is_append_only');
    await rejects(db.q(superuser, `delete from public.audit_logs`), 'audit_log_is_append_only');
    await rejects(db.q(superuser, `truncate public.audit_logs`), 'audit_log_is_append_only');
  });

  it('notifies other real members, never the actor or placeholders', async () => {
    const id = await db.rpc<string>('rpc_create_expense', [vismay, space, lunchPayload()]);
    const rows = await db.q<{ user_id: string }>(superuser,
      `select user_id from public.notifications where type = 'expense_created' and payload ->> 'expense_id' = $1`, [id]);
    expect(rows.map((r) => r.user_id).sort()).toEqual([friendA, friendB].sort()); // not Vismay (actor), not C (placeholder)
    await db.rpc('rpc_void_expense', [vismay, id, 1, 'test cleanup']);
  });
});

describe('settlements', () => {
  it('pending does not move balances; the counterparty confirms', async () => {
    const before = await db.balances(space);
    const id = await db.rpc<string>('rpc_record_settlement', [friendB, space, { client_request_id: crid(), from_member: mB, to_member: mV, amount_minor: '20000', method: 'upi' }]);
    expect(await db.balances(space)).toEqual(before);
    await rejects(db.rpc('rpc_respond_settlement', [friendB, id, 'confirm', null]), 'not_counterparty'); // can't mark own debt paid
    await rejects(db.rpc('rpc_respond_settlement', [friendA, id, 'confirm', null]), 'not_counterparty'); // bystander
    expect(await db.rpc('rpc_respond_settlement', [vismay, id, 'confirm', null])).toBe('confirmed');
    const after = await db.balances(space);
    expect(after['Friend B']).toBe(before['Friend B']! + 20000n);
    expect(after.Vismay).toBe(before.Vismay! - 20000n);
    await rejects(db.rpc('rpc_respond_settlement', [vismay, id, 'confirm', null]), 'settlement_not_pending');
  });

  it('confirmed settlements are locked', async () => {
    const id = (await db.one<{ id: string }>(superuser, `select id from public.settlements where status = 'confirmed' limit 1`)).id;
    await rejects(db.tx(`update public.settlements set amount_minor = 1 where id = '${id}'`), 'settlement_locked');
  });

  it('disputes are excluded until an admin resolves them, and an admin cannot confirm their own', async () => {
    const before = await db.balances(space);
    const id = await db.rpc<string>('rpc_record_settlement', [vismay, space, { client_request_id: crid(), from_member: mV, to_member: mA, amount_minor: '5000' }]);
    expect(await db.rpc('rpc_respond_settlement', [friendA, id, 'dispute', 'never got it'])).toBe('disputed');
    expect(await db.balances(space)).toEqual(before);
    await rejects(db.rpc('rpc_resolve_settlement', [friendB, id, 'confirmed', 'x']), 'admin_only');
    await rejects(db.rpc('rpc_resolve_settlement', [vismay, id, 'confirmed', 'x']), 'cannot_resolve_own');
    await db.rpc('rpc_cancel_settlement', [vismay, id, 'my mistake']);
    const events = await db.q<{ event: string }>(superuser, `select event from public.settlement_events where settlement_id = $1 order by at, event`, [id]);
    expect(events.map((e) => e.event).sort()).toEqual(['cancelled', 'disputed', 'recorded']);
  });

  it('only a party can record; repeats are idempotent', async () => {
    await rejects(db.rpc('rpc_record_settlement', [friendA, space, { client_request_id: crid(), from_member: mB, to_member: mV, amount_minor: '1' }]), 'must_be_party');
    const r = crid();
    const a = await db.rpc<string>('rpc_record_settlement', [friendB, space, { client_request_id: r, from_member: mB, to_member: mV, amount_minor: '100' }]);
    const b = await db.rpc<string>('rpc_record_settlement', [friendB, space, { client_request_id: r, from_member: mB, to_member: mV, amount_minor: '100' }]);
    expect(b).toBe(a);
    await db.rpc('rpc_cancel_settlement', [friendB, a, null]);
  });

  it('a placeholder counterparty can be vouched for by another real member, not the initiator', async () => {
    const id = await db.rpc<string>('rpc_record_settlement', [vismay, space, { client_request_id: crid(), from_member: mV, to_member: mC, amount_minor: '700' }]);
    await rejects(db.rpc('rpc_respond_settlement', [vismay, id, 'confirm', null]), 'not_counterparty');
    expect(await db.rpc('rpc_respond_settlement', [friendA, id, 'confirm', 'C told me'])).toBe('confirmed');
  });
});

describe('leaving', () => {
  it('is blocked while the balance is non-zero', async () => {
    await rejects(db.rpc('rpc_leave_space', [friendB, space]), 'balance_not_zero');
  });
  it('the last owner cannot leave', async () => {
    const solo = await db.rpc<string>('rpc_create_space', [vismay, { name: 'Solo' }]);
    await rejects(db.rpc('rpc_leave_space', [vismay, solo]), 'last_owner');
  });
});

describe('the database agrees with the money package', () => {
  it('golden ledgers, written through the rpc layer, give the same balances in SQL and TypeScript', async () => {
    const golden = loadGolden();
    for (const g of golden.ledgers) {
      const names = [...new Set(g.expenses.flatMap((e) => [...e.payers, ...e.participants].map((x) => x.memberId)))];
      const owner = await db.createUser(`golden-${crid().slice(0, 8)}`);
      const sp = await db.rpc<string>('rpc_create_space', [owner, { name: g.name.slice(0, 80), placeholders: names }]);
      const id = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await db.memberId(sp, n)] as const)));
      for (const e of g.expenses) {
        await db.rpc('rpc_create_expense', [owner, sp, {
          client_request_id: crid(), title: 'golden', amount_minor: s(e.payers.reduce((a, p) => a + p.amount, 0n)), split_method: 'exact',
          payers: e.payers.map((p) => ({ member_id: id[p.memberId], paid_minor: s(p.amount) })),
          participants: e.participants.map((p) => ({ member_id: id[p.memberId], share_minor: s(p.amount) })),
        }]);
      }
      // Settlements between placeholders are confirmed directly here; the lifecycle is tested above.
      for (const st of g.settlements) {
        await db.tx(`insert into public.settlements (space_id, from_member, to_member, amount_minor, currency, status, confirmed_at, initiated_by, client_request_id)
          values ('${sp}', '${id[st.from]}', '${id[st.to]}', ${st.amount}, 'INR', '${st.status}', ${st.status === 'confirmed' ? 'now()' : 'null'}, '${id[st.from]}', gen_random_uuid())`);
      }
      const dbBal = await db.balances(sp);
      delete dbBal[(await db.one<{ display_name: string }>(superuser, `select display_name from public.profiles where id = $1`, [owner])).display_name];
      expect(dbBal).toEqual(g.expectedBalances);
      expect(Object.fromEntries(computeBalances(g.expenses, g.settlements))).toEqual(g.expectedBalances);
    }
  });

  it('a split built by the money package is accepted as-is, and suggestions settle the DB balances', async () => {
    const seed = crid();
    const built = buildExpense({
      total: 100000n, seed,
      payers: [{ memberId: mA, amount: 100000n }],
      split: { method: 'shares', weights: [{ memberId: mV, weight: 3n }, { memberId: mB, weight: 2n }, { memberId: mC, weight: 2n }] },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    await db.rpc('rpc_create_expense', [friendA, space, {
      client_request_id: seed, title: 'Movie', amount_minor: '100000', split_method: 'shares',
      payers: built.value.payers.map((p) => ({ member_id: p.memberId, paid_minor: s(p.amount) })),
      participants: built.value.participants.map((p) => ({ member_id: p.memberId, share_minor: s(p.share), split_input: s(p.splitInput!) })),
    }]);

    const rows = await db.q<{ member_id: string; balance_minor: string }>(superuser, `select member_id, balance_minor::text from public.member_balances where space_id = $1`, [space]);
    const bal = new Map(rows.map((r) => [r.member_id, BigInt(r.balance_minor)]));
    const payments = suggestSettlements(bal);
    for (const p of payments) {
      bal.set(p.from, bal.get(p.from)! + p.amount);
      bal.set(p.to, bal.get(p.to)! - p.amount);
    }
    expect([...bal.values()].every((v) => v === 0n)).toBe(true);
  });
});
