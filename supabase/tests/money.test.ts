/**
 * My Money accounting, checked against the worked table in the architecture proposal (§10.2):
 *
 *   Allowance ₹5,000                        income +5,000   tracked +5,000
 *   Personal expense ₹200                   spending +200   tracked −200
 *   I pay a ₹400 lunch, my share ₹100       spending +100   tracked −400   receivable +300
 *   A friend pays a ₹400 lunch, share ₹100  spending +100   tracked 0      payable +100
 *   Friends repay me ₹300 (confirmed)       income 0        tracked +300   receivable −300
 *   I repay ₹100 (confirmed)                spending 0      tracked −100   payable −100
 *   Contribute ₹500 to a goal               spending 0      tracked 0      saved +500
 */
import { decodeMoney, namedCall } from '@settlekar/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { TestDb, crid, rejects, superuser, user } from './support/db.js';

let db: TestDb;
let me: string, a: string, b: string, c: string;
let space: string, space2: string;
const m: Record<string, string> = {}; // members in space 1 (lunch club)
const m2: Record<string, string> = {}; // members in space 2 (another group)

const FROM = '2000-01-01T00:00:00Z';
const TO = '2100-01-01T00:00:00Z';

type Summary = {
  tracked_minor: bigint; income_minor: bigint; spending_minor: bigint; receivable_minor: bigint; payable_minor: bigint;
  saved_minor: bigint; available_minor: bigint; net_position_minor: bigint; has_opening_balance: boolean;
  by_category: { key: string; amount_minor: bigint }[];
};

async function summary(who = me): Promise<Summary> {
  const { sql, params } = namedCall('api_money_summary', { p_from: FROM, p_to: TO });
  return decodeMoney((await db.one<{ r: unknown }>(user(who), sql, params)).r);
}
const category = async (name: string, kind = 'expense') =>
  (await db.one<{ id: string }>(superuser, `select id from public.personal_categories where name = $1 and kind = $2 and is_default`, [name, kind])).id;
const personal = (type: string, amount: number, categoryId: string | null = null) =>
  db.q(user(me), `insert into public.personal_transactions (user_id, type, amount_minor, category_id) values ($1, $2, $3, $4)`, [me, type, amount, categoryId]);
/** A ₹400 lunch split four ways. I pay in space 1; friend A pays in space 2 (a different group). */
const lunch = (payer: 'me' | 'a') => {
  const [sp, mm] = payer === 'me' ? [space, m] : [space2, m2];
  return db.rpc<string>('rpc_create_expense', [payer === 'me' ? me : a, sp, {
    client_request_id: crid(), title: 'Lunch', category: 'food', amount_minor: '40000', split_method: 'equal',
    payers: [{ member_id: mm[payer], paid_minor: '40000' }],
    participants: ['me', 'a', 'b', 'c'].map((k) => ({ member_id: mm[k], share_minor: '10000' })),
  }]);
};
async function settle(sp: 1 | 2, from: string, to: string, amount: string, who: string, confirmer: string) {
  const [spaceId, mm] = sp === 1 ? [space, m] : [space2, m2];
  const id = await db.rpc<string>('rpc_record_settlement', [who, spaceId, { client_request_id: crid(), from_member: mm[from], to_member: mm[to], amount_minor: amount }]);
  await db.rpc('rpc_respond_settlement', [confirmer, id, 'confirm', null]);
}

beforeAll(async () => {
  db = await TestDb.create();
  [me, a, b, c] = (await Promise.all(['Me', 'A', 'B', 'C'].map((n) => db.createUser(n)))) as [string, string, string, string];
  space = await db.rpc<string>('rpc_create_space', [me, { name: 'Lunch club' }]);
  await db.tx(`insert into public.space_members (space_id, user_id, display_name) values ('${space}', '${a}', 'A'), ('${space}', '${b}', 'B'), ('${space}', '${c}', 'C')`);
  space2 = await db.rpc<string>('rpc_create_space', [a, { name: 'Other group' }]);
  await db.tx(`insert into public.space_members (space_id, user_id, display_name) values ('${space2}', '${me}', 'Me'), ('${space2}', '${b}', 'B'), ('${space2}', '${c}', 'C')`);
  for (const [k, n] of [['me', 'Me'], ['a', 'A'], ['b', 'B'], ['c', 'C']] as const) {
    m[k] = await db.memberId(space, n);
    m2[k] = await db.memberId(space2, n);
  }
});

describe('My Money follows the proposal’s accounting table', () => {
  it('allowance is income', async () => {
    await personal('income', 500000, await category('Allowance', 'income'));
    expect(await summary()).toMatchObject({ income_minor: 500000n, tracked_minor: 500000n, spending_minor: 0n });
  });

  it('a personal expense is spending and cash out', async () => {
    await personal('expense', 20000, await category('Food'));
    expect(await summary()).toMatchObject({ spending_minor: 20000n, tracked_minor: 480000n });
  });

  it('paying a ₹400 lunch with a ₹100 share: ₹100 spending, ₹400 cash out, ₹300 receivable', async () => {
    await lunch('me');
    expect(await summary()).toMatchObject({ spending_minor: 30000n, tracked_minor: 440000n, receivable_minor: 30000n, payable_minor: 0n });
  });

  it('a friend paying the lunch: ₹100 spending, no cash, ₹100 payable', async () => {
    await lunch('a');
    expect(await summary()).toMatchObject({ spending_minor: 40000n, tracked_minor: 440000n, payable_minor: 10000n });
  });

  it('friends repaying me ₹300 is NOT income; it reduces what I’m owed', async () => {
    await settle(1, 'b', 'me', '10000', b, me);
    await settle(1, 'c', 'me', '10000', c, me);
    await settle(1, 'a', 'me', '10000', a, me);
    // Receivable and payable are GROSS across spaces: space 1 is now settled, space 2 still owes A.
    expect(await summary()).toMatchObject({ income_minor: 500000n, tracked_minor: 470000n, receivable_minor: 0n, payable_minor: 10000n });
  });

  it('my ₹100 repayment is NOT spending; tracked drops by ₹100 and nothing is owed', async () => {
    await settle(2, 'me', 'a', '10000', me, a);
    expect(await summary()).toMatchObject({ spending_minor: 40000n, tracked_minor: 460000n, receivable_minor: 0n, payable_minor: 0n });
  });

  it('a goal contribution is not spending and leaves tracked alone, but reduces what’s available', async () => {
    const goal = (await db.one<{ id: string }>(user(me), `insert into public.savings_goals (user_id, name, target_minor) values ($1, 'Bike', 1500000) returning id`, [me])).id;
    await db.q(user(me), `insert into public.goal_contributions (goal_id, user_id, amount_minor) values ($1, $2, 50000)`, [goal, me]);
    expect(await summary()).toMatchObject({ spending_minor: 40000n, tracked_minor: 460000n, saved_minor: 50000n, available_minor: 410000n, net_position_minor: 460000n });
  });

  it('spending by category merges personal and shared (food: ₹200 personal + ₹100 + ₹100 shares)', async () => {
    expect((await summary()).by_category).toEqual([{ key: 'food', amount_minor: 40000n }]);
  });

  it('voiding a shared expense reverses everything it did', async () => {
    const before = await summary();
    const id = await lunch('me');
    await db.rpc('rpc_void_expense', [me, id, 1, 'test']);
    expect(await summary()).toEqual(before);
  });

  it('opening balance and a signed adjustment ("adjust to actual") move tracked, not income', async () => {
    await personal('opening_balance', 100000);
    await personal('adjustment', -2500);
    const s = await summary();
    expect(s).toMatchObject({ has_opening_balance: true, tracked_minor: 557500n, income_minor: 500000n });
  });

  it('soft-deleted personal entries stop counting', async () => {
    await db.q(user(me), `update public.personal_transactions set deleted_at = now() where type = 'adjustment'`);
    expect((await summary()).tracked_minor).toBe(560000n);
  });
});

describe('personal data is private and validated', () => {
  it('another user sees their own (empty) summary, never mine', async () => {
    const outsider = await db.createUser('Outsider');
    expect(await summary(outsider)).toMatchObject({ tracked_minor: 0n, saved_minor: 0n, spending_minor: 0n });
  });

  it('a transaction cannot use someone else’s category, or one of the wrong kind', async () => {
    const theirs = (await db.one<{ id: string }>(user(a), `insert into public.personal_categories (user_id, name, kind) values ($1, 'Secret', 'expense') returning id`, [a])).id;
    await rejects(personal('expense', 100, theirs), 'invalid_category');
    await rejects(personal('income', 100, await category('Food')), 'category_kind_mismatch');
  });

  it('activity lists personal, shared, repayment and goal items, newest first', async () => {
    const { sql, params } = namedCall('api_money_activity', {});
    const items = decodeMoney<{ kind: string; occurred_at: string }[]>((await db.one<{ r: unknown }>(user(me), sql, params)).r);
    expect(new Set(items.map((i) => i.kind))).toEqual(new Set(['personal', 'shared', 'settlement', 'goal']));
    const t = items.map((i) => Date.parse(i.occurred_at));
    expect([...t].sort((x, y) => y - x)).toEqual(t);
  });

  it('goals show the derived saved amount, and withdrawals can’t exceed it', async () => {
    const { sql } = namedCall('api_goals', {});
    const goals = decodeMoney<{ id: string; saved_minor: bigint }[]>((await db.one<{ r: unknown }>(user(me), sql)).r);
    expect(goals[0]!.saved_minor).toBe(50000n);
    await rejects(db.q(user(me), `insert into public.goal_contributions (goal_id, user_id, amount_minor) values ($1, $2, -50001)`, [goals[0]!.id, me]), 'withdrawal_exceeds_saved');
    const other = await db.createUser('Nosy');
    const { sql: s2, params: p2 } = namedCall('api_goal', { p_goal: goals[0]!.id });
    expect((await db.one<{ r: unknown }>(user(other), s2, p2)).r).toBeNull();
  });
});
