import { decodeMoney, namedCall } from '@settlekar/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { TestDb, crid, rejects, superuser, user } from './support/db.js';

let db: TestDb;
let alice: string, bob: string;
let trip: string, mA: string, mB: string;

const read = async <T>(who: string, fn: string, args: Record<string, unknown>) => {
  const { sql, params } = namedCall(fn, args);
  return decodeMoney<T>((await db.one<{ r: unknown }>(user(who), sql, params)).r);
};
const call = (who: string, fn: string, args: Record<string, unknown>) => read<unknown>(who, fn, args);

beforeAll(async () => {
  db = await TestDb.create();
  alice = await db.createUser('Alice');
  bob = await db.createUser('Bob');
  trip = await db.rpc<string>('rpc_create_space', [alice, { type: 'trip', name: 'Goa', trip: { destination: 'Goa', start_date: '2027-01-02', end_date: '2027-01-05', budget_minor: '2000000' } }]);
  await db.tx(`insert into public.space_members (space_id, user_id, display_name) values ('${trip}', '${bob}', 'Bob')`);
  mA = await db.memberId(trip, 'Alice');
  mB = await db.memberId(trip, 'Bob');
});

describe('trips', () => {
  it('admins edit trip details; only trip spaces accept them', async () => {
    await db.rpc('rpc_update_space', [alice, trip, { trip: { budget_minor: '2500000' } }]);
    const td = await db.one<{ destination: string; budget_minor: string }>(superuser, `select destination, budget_minor::text from public.trip_details where space_id = $1`, [trip]);
    expect(td).toEqual({ destination: 'Goa', budget_minor: '2500000' }); // destination kept
    const friends = await db.rpc<string>('rpc_create_space', [alice, { name: 'Flat' }]);
    await rejects(db.rpc('rpc_update_space', [alice, friends, { trip: { destination: 'x' } }]), 'trip_details_need_trip_space');
    await rejects(db.rpc('rpc_update_space', [bob, trip, { trip: { budget_minor: '1' } }]), 'admin_only');
  });

  it('end date cannot be before the start date', async () => {
    await rejects(db.rpc('rpc_update_space', [alice, trip, { trip: { end_date: '2027-01-01' } }]), /check constraint/);
  });

  it('the trip summary totals spending by day (viewer time zone), category and person', async () => {
    const expense = (title: string, amount: string, at: string, category: string) =>
      db.rpc('rpc_create_expense', [alice, trip, {
        client_request_id: crid(), title, amount_minor: amount, split_method: 'equal', category, occurred_at: at,
        payers: [{ member_id: mA, paid_minor: amount }],
        participants: [{ member_id: mA, share_minor: String(Number(amount) / 2) }, { member_id: mB, share_minor: String(Number(amount) / 2) }],
      }]);
    await expense('Beach shack', '120000', '2027-01-02T14:00:00Z', 'food');
    // 20:00 UTC on 2 Jan is 01:30 on 3 Jan in India, so it lands on the 3rd for an Indian viewer.
    await expense('Cab', '80000', '2027-01-02T20:00:00Z', 'transport');
    const s = await read<{ total_minor: bigint; by_day: { day: string; amount_minor: bigint }[]; by_category: { key: string }[]; by_member: { member_id: string; paid_minor: bigint; share_minor: bigint }[]; trip: { budget_minor: bigint } }>(
      bob, 'api_trip_summary', { p_space: trip, p_tz: 'Asia/Kolkata' });
    expect(s.total_minor).toBe(200000n);
    expect(s.trip.budget_minor).toBe(2500000n);
    expect(s.by_day).toEqual([{ day: '2027-01-02', amount_minor: 120000n }, { day: '2027-01-03', amount_minor: 80000n }]);
    expect(s.by_category.map((c) => c.key)).toEqual(['food', 'transport']);
    expect(s.by_member.find((m) => m.member_id === mA)).toMatchObject({ paid_minor: 200000n, share_minor: 100000n });
    const utc = await read<{ by_day: { day: string }[] }>(bob, 'api_trip_summary', { p_space: trip, p_tz: 'UTC' });
    expect(utc.by_day.map((d) => d.day)).toEqual(['2027-01-02']);
  });

  it('outsiders get nothing', async () => {
    const eve = await db.createUser('Eve');
    expect(await call(eve, 'api_trip_summary', { p_space: trip, p_tz: 'UTC' })).toBeNull();
  });
});

describe('item-wise expenses', () => {
  const itemized = (over: Record<string, unknown> = {}) => ({
    client_request_id: crid(), title: 'Dinner', amount_minor: '105000', split_method: 'items', category: 'food',
    payers: [{ member_id: mA, paid_minor: '105000' }],
    participants: [{ member_id: mA, share_minor: '63000' }, { member_id: mB, share_minor: '42000' }],
    items: [
      { name: 'Thali', amount_minor: '60000', position: 0, assignees: [{ member_id: mA }] },
      { name: 'Juice', amount_minor: '40000', position: 1, assignees: [{ member_id: mB }] },
    ],
    charges: [{ kind: 'tax', amount_minor: '5000', allocation: 'proportional' }],
    ...over,
  });

  it('stores items and charges, and returns them for editing', async () => {
    const id = await db.rpc<string>('rpc_create_expense', [alice, trip, itemized()]);
    const e = await read<{ items: { name: string; amount_minor: bigint; assignees: { member_id: string }[] }[]; charges: { kind: string; amount_minor: bigint }[] }>(
      bob, 'api_expense', { p_expense: id });
    expect(e.items.map((i) => [i.name, i.amount_minor])).toEqual([['Thali', 60000n], ['Juice', 40000n]]);
    expect(e.items[1]!.assignees).toEqual([{ member_id: mB, weight: 1 }]);
    expect(e.charges).toEqual([{ id: expect.any(String), kind: 'tax', amount_minor: 5000n, allocation: 'proportional' }]);
  });

  it('items + charges must equal the amount, at commit', async () => {
    await rejects(db.rpc('rpc_create_expense', [alice, trip, itemized({ charges: [] })]), 'items_total_mismatch');
  });

  it('every item needs at least one person', async () => {
    await rejects(db.rpc('rpc_create_expense', [alice, trip, itemized({
      items: [{ name: 'Thali', amount_minor: '60000', assignees: [{ member_id: mA }] }, { name: 'Juice', amount_minor: '40000', assignees: [] }],
    })]), 'item_needs_assignee');
  });
});

describe('Spend With Purpose', () => {
  let goal: string;
  type Summary = { tracked_minor: bigint; spending_minor: bigint; saved_minor: bigint };
  const summary = () => read<Summary>(alice, 'api_money_summary', { p_from: '2000-01-01T00:00:00Z', p_to: '2100-01-01T00:00:00Z' });
  const decide = (p: Record<string, unknown>) => call(alice, 'user_spend_decision', { p: { client_request_id: crid(), ...p } });

  beforeAll(async () => {
    goal = (await db.one<{ id: string }>(user(alice), `insert into public.savings_goals (user_id, name, target_minor) values ($1, 'Bike', 1500000) returning id`, [alice])).id;
  });

  it('redirect: the whole amount goes to the goal, nothing is spent, tracked balance unchanged', async () => {
    const before = await summary();
    await decide({ amount_minor: '7000', description: 'Pizza', outcome: 'redirected', goal_id: goal });
    const after = await summary();
    expect(after.saved_minor - before.saved_minor).toBe(7000n);
    expect(after.spending_minor).toBe(before.spending_minor);
    expect(after.tracked_minor).toBe(before.tracked_minor);
  });

  it('partial: part to the goal, the rest becomes a personal expense', async () => {
    const before = await summary();
    await decide({ amount_minor: '10000', description: 'Shoes', outcome: 'partial', redirected_minor: '4000', goal_id: goal });
    const after = await summary();
    expect(after.saved_minor - before.saved_minor).toBe(4000n);
    expect(after.spending_minor - before.spending_minor).toBe(6000n);
    expect(before.tracked_minor - after.tracked_minor).toBe(6000n);
  });

  it('skip: logged as considered-and-avoided, but never raises saved money', async () => {
    const before = await summary();
    await decide({ amount_minor: '50000', description: 'Headphones', outcome: 'skipped' });
    expect(await summary()).toEqual(before);
    const d = await read<{ skipped_minor: bigint; redirected_minor: bigint; count: number }>(alice, 'api_spend_decisions', {});
    expect(d).toMatchObject({ skipped_minor: 50000n, redirected_minor: 11000n, count: 3 });
  });

  it('spend: recorded as a normal personal expense', async () => {
    const before = await summary();
    await decide({ amount_minor: '2000', description: 'Chai', outcome: 'spent' });
    expect((await summary()).spending_minor - before.spending_minor).toBe(2000n);
  });

  it('is idempotent, and rejects bad partials and other people’s goals', async () => {
    const id = crid();
    const a = await call(alice, 'user_spend_decision', { p: { client_request_id: id, amount_minor: '100', outcome: 'skipped' } });
    const b = await call(alice, 'user_spend_decision', { p: { client_request_id: id, amount_minor: '100', outcome: 'skipped' } });
    expect(b).toBe(a);
    await rejects(decide({ amount_minor: '100', outcome: 'partial', redirected_minor: '100', goal_id: goal }), 'partial_amount_invalid');
    const bobGoal = (await db.one<{ id: string }>(user(bob), `insert into public.savings_goals (user_id, name, target_minor) values ($1, 'Bob’s', 1000) returning id`, [bob])).id;
    await rejects(decide({ amount_minor: '100', outcome: 'redirected', goal_id: bobGoal }), 'goal_required');
  });
});

describe('monthly figures', () => {
  it('returns the last N months, oldest first, with zeros for quiet months', async () => {
    const m = await read<{ month: string; spending_minor: bigint }[]>(alice, 'api_money_monthly', { p_months: 3, p_tz: 'Asia/Kolkata' });
    expect(m).toHaveLength(3);
    expect(m.map((x) => x.month)).toEqual([...m.map((x) => x.month)].sort());
    expect(m[2]!.spending_minor).toBeGreaterThan(0n); // this month has Alice's shares and spends
  });
});
