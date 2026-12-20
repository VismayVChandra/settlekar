import { decodeMoney, namedCall } from '@settlekar/api';
import { beforeAll, describe, expect, it } from 'vitest';
import { TestDb, crid, rejects, superuser, user } from './support/db.js';

let db: TestDb;
let me: string, other: string;

const call = async <T>(who: string, fn: string, args: Record<string, unknown>) => {
  const { sql, params } = namedCall(fn, args);
  return decodeMoney<T>((await db.one<{ r: unknown }>(user(who), sql, params)).r);
};
/** A UTC calendar date `offset` days from today, as YYYY-MM-DD. */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const at = (offset: number) => `${day(offset)}T12:00:00Z`;
const cat = async (name: string) =>
  (await db.one<{ id: string }>(superuser, `select id from public.personal_categories where name = $1 and is_default and kind = 'expense'`, [name])).id;
const spend = async (amount: number, offset: number, category = 'Food', intent: string | null = null) =>
  db.q(user(me), `insert into public.personal_transactions (user_id, type, amount_minor, category_id, occurred_at, intent_tag) values ($1, 'expense', $2, $3, $4, $5)`,
    [me, amount, await cat(category), at(offset), intent]);

beforeAll(async () => {
  db = await TestDb.create();
  me = await db.createUser('Me');
  other = await db.createUser('Other');
});

describe('wishlist', () => {
  const addItem = async (name: string, price: number | null, coolDays = 7) =>
    (await db.one<{ id: string }>(user(me),
      `insert into public.wishlist_items (user_id, name, est_price_minor, cooling_off_ends_at) values ($1, $2, $3, now() + make_interval(days => $4)) returning id`,
      [me, name, price, coolDays])).id;
  const resolve = (who: string, p: Record<string, unknown>) => call<string>(who, 'user_wishlist_resolve', { p: { client_request_id: crid(), ...p } });

  it('lists items with whether the cooling-off is over', async () => {
    await addItem('Headphones', 250000, 7);
    await addItem('Book', 50000, 0);
    const list = await call<{ name: string; ready: boolean; est_price_minor: bigint }[]>(me, 'api_wishlist', {});
    expect(Object.fromEntries(list.map((i) => [i.name, i.ready]))).toEqual({ Headphones: false, Book: true });
    expect(list.find((i) => i.name === 'Book')!.est_price_minor).toBe(50000n);
  });

  it('buy: records a planned personal expense for what it really cost', async () => {
    const id = await addItem('Shoes', 300000, 0);
    await resolve(me, { item_id: id, action: 'buy', amount_minor: '279900', category_id: await cat('Shopping') });
    const t = await db.one<{ amount_minor: string; intent_tag: string; note: string }>(superuser,
      `select amount_minor::text, intent_tag, note from public.personal_transactions where id = (select personal_txn_id from public.wishlist_items where id = $1)`, [id]);
    expect(t).toEqual({ amount_minor: '279900', intent_tag: 'planned', note: 'Shoes' });
  });

  it('goal: turns the item into a savings goal for its price', async () => {
    const id = await addItem('Bike', 1500000, 7);
    const goal = await resolve(me, { item_id: id, action: 'goal' });
    const g = await db.one<{ name: string; target_minor: string }>(superuser, `select name, target_minor::text from public.savings_goals where id = $1`, [goal]);
    expect(g).toEqual({ name: 'Bike', target_minor: '1500000' });
    expect((await db.one<{ status: string }>(superuser, `select status from public.wishlist_items where id = $1`, [id])).status).toBe('moved_to_goal');
  });

  it('drop, and an item can only be decided once', async () => {
    const id = await addItem('Gadget', 99900);
    await resolve(me, { item_id: id, action: 'drop' });
    await rejects(resolve(me, { item_id: id, action: 'buy' }), 'wishlist_item_resolved');
  });

  it('a goal needs a price; nobody else can decide my items', async () => {
    const id = await addItem('Something', null);
    await rejects(resolve(me, { item_id: id, action: 'goal' }), 'price_needed_for_goal');
    await rejects(resolve(other, { item_id: id, action: 'drop' }), 'wishlist_item_not_found');
  });
});

describe('intent insights', () => {
  it('splits personal spending by intent tag, with the previous period alongside', async () => {
    const u = await db.createUser('Tagger');
    const add = (amount: number, offset: number, intent: string | null) =>
      db.q(user(u), `insert into public.personal_transactions (user_id, type, amount_minor, occurred_at, intent_tag) values ($1, 'expense', $2, $3, $4)`, [u, amount, at(offset), intent]);
    await add(10000, -1, 'impulse');
    await add(5000, -2, 'impulse');
    await add(20000, -1, 'necessary');
    await add(7000, -3, null);
    await add(30000, -12, 'impulse'); // previous 10-day window
    const r = await call<{ tag: string; amount_minor: bigint; count: number; previous_minor: bigint }[]>(u, 'api_intent_breakdown',
      { p_from: `${day(-9)}T00:00:00Z`, p_to: `${day(1)}T00:00:00Z` });
    const by = Object.fromEntries(r.map((x) => [x.tag, x]));
    expect(by.impulse).toMatchObject({ amount_minor: 15000n, count: 2, previous_minor: 30000n });
    expect(by.necessary).toMatchObject({ amount_minor: 20000n, count: 1 });
    expect(by.untagged).toMatchObject({ amount_minor: 7000n, count: 1 });
    expect(by.planned).toMatchObject({ amount_minor: 0n, count: 0 });
  });
});

describe('challenges', () => {
  type C = { id: string; template: string; status: string; value_days: number | null; target_days: number | null; value_minor: bigint | null; days_left: number };
  const start = async (template: string, params: Record<string, unknown>, from: number, to: number) =>
    (await db.one<{ id: string }>(user(me),
      `insert into public.personal_challenges (user_id, template, params, starts_on, ends_on) values ($1, $2, $3::jsonb, $4, $5) returning id`,
      [me, template, JSON.stringify(params), day(from), day(to)])).id;
  const get = async (id: string) => (await call<C[]>(me, 'api_challenges', { p_tz: 'UTC' })).find((c) => c.id === id)!;

  it('no-spend days count elapsed days without spending, and fail once the target is out of reach', async () => {
    const u0 = await db.createUser('Fresh');
    const fresh = (await db.one<{ id: string }>(user(u0),
      `insert into public.personal_challenges (user_id, template, params, starts_on, ends_on) values ($1, 'no_spend_days', '{"target_days": 5}', $2, $3) returning id`,
      [u0, day(-3), day(3)])).id;
    await db.q(user(u0), `insert into public.personal_transactions (user_id, type, amount_minor, occurred_at) values ($1, 'expense', 100, $2)`, [u0, at(-1)]);
    const c = (await call<C[]>(u0, 'api_challenges', { p_tz: 'UTC' })).find((x) => x.id === fresh)!;
    // 4 days elapsed (−3..today), 1 of them had spending → 3 no-spend days, 3 days left → 5 still possible
    expect(c).toMatchObject({ status: 'active', value_days: 3, target_days: 5, days_left: 3 });
    const tough = (await db.one<{ id: string }>(user(u0),
      `insert into public.personal_challenges (user_id, template, params, starts_on, ends_on) values ($1, 'no_spend_days', '{"target_days": 7}', $2, $3) returning id`,
      [u0, day(-3), day(3)])).id;
    expect((await call<C[]>(u0, 'api_challenges', { p_tz: 'UTC' })).find((x) => x.id === tough)!.status).toBe('failed');
  });

  it('a category cap fails as soon as it is exceeded, counting shared shares too', async () => {
    const id = await start('category_cap', { category: 'food', cap_minor: 10000 }, -2, 5);
    await spend(5000, -1, 'Food');
    expect(await get(id)).toMatchObject({ status: 'active', value_minor: 5000n });
    // A shared food expense where my share is ₹60 pushes it over ₹100.
    const space = await db.rpc<string>('rpc_create_space', [me, { name: 'Lunch', placeholders: ['Pal'] }]);
    const [mMe, mPal] = [await db.memberId(space, 'Me'), await db.memberId(space, 'Pal')];
    await db.rpc('rpc_create_expense', [me, space, {
      client_request_id: crid(), title: 'Lunch', category: 'food', amount_minor: '12000', split_method: 'equal', occurred_at: at(0),
      payers: [{ member_id: mPal, paid_minor: '12000' }],
      participants: [{ member_id: mMe, share_minor: '6000' }, { member_id: mPal, share_minor: '6000' }],
    }]);
    expect(await get(id)).toMatchObject({ status: 'failed', value_minor: 11000n });
  });

  it('a save challenge completes as soon as the target is reached', async () => {
    const id = await start('save_amount', { target_minor: 50000 }, -1, 6);
    expect((await get(id)).status).toBe('active');
    const goal = (await db.one<{ id: string }>(user(me), `insert into public.savings_goals (user_id, name, target_minor) values ($1, 'Trip', 900000) returning id`, [me])).id;
    await db.q(user(me), `insert into public.goal_contributions (goal_id, user_id, amount_minor) values ($1, $2, 50000)`, [goal, me]);
    expect(await get(id)).toMatchObject({ status: 'completed', value_minor: 50000n });
  });

  it('upcoming, finished, and abandoned challenges', async () => {
    const later = await start('save_amount', { target_minor: 100 }, 2, 9);
    expect((await get(later)).status).toBe('upcoming');
    const past = await start('category_cap', { category: 'education', cap_minor: 100 }, -20, -10);
    expect((await get(past)).status).toBe('completed'); // stayed under the cap all along
    await db.q(user(me), `update public.personal_challenges set status = 'abandoned' where id = $1`, [later]);
    expect((await get(later)).status).toBe('abandoned');
  });

  it('rejects bad templates and targets, and locks the terms once started', async () => {
    await rejects(start('mystery', {}, 0, 3), 'challenge_template_invalid');
    await rejects(start('no_spend_days', { target_days: 9 }, 0, 3), 'challenge_target_invalid');
    await rejects(start('category_cap', { category: 'gold', cap_minor: 10 }, 0, 3), 'challenge_target_invalid');
    await rejects(start('save_amount', { target_minor: 10 }, 0, 120), 'challenge_too_long');
    const id = await start('save_amount', { target_minor: 10 }, 0, 3);
    await rejects(db.q(user(me), `update public.personal_challenges set params = '{"target_minor": 1}' where id = $1`, [id]), 'challenge_locked');
  });

  it('challenges are private', async () => {
    expect(await call<C[]>(other, 'api_challenges', { p_tz: 'UTC' })).toEqual([]);
  });
});
