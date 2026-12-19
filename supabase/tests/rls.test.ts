/**
 * RLS test matrix. Space 1 has: A (owner), B (member), L (left), R (removed), P (placeholder).
 * Space 2 has: C. Plus an anonymous caller. Every table gets "can read" and "cannot write" checks.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { TestDb, anon, crid, rejects, service, superuser, user, type Who } from './support/db.js';

let db: TestDb;
let A: string, B: string, L: string, R: string, C: string;
let s1: string, s2: string;
let mA: string, mB: string, mL: string, mR: string, mP: string, mC: string;
let expense: string, settlement: string, goal: string;

/** Count rows a caller can see; "permission denied" counts as 0 (anon has no grants at all). */
async function visible(who: Who, sql: string, params: unknown[] = []): Promise<number> {
  try {
    return (await db.q(who, sql, params)).length;
  } catch (e) {
    if (/permission denied/.test((e as Error).message)) return 0;
    throw e;
  }
}

beforeAll(async () => {
  db = await TestDb.create();
  [A, B, L, R, C] = (await Promise.all(['A', 'B', 'L', 'R', 'C'].map((n) => db.createUser(n)))) as [string, string, string, string, string];
  s1 = await db.rpc<string>('rpc_create_space', [A, { name: 'Space 1', placeholders: ['P'] }]);
  s2 = await db.rpc<string>('rpc_create_space', [C, { name: 'Space 2' }]);
  await db.tx(`insert into public.space_members (space_id, user_id, display_name) values
    ('${s1}', '${B}', 'B'), ('${s1}', '${L}', 'L'), ('${s1}', '${R}', 'R')`);
  [mA, mB, mL, mR, mP, mC] = await Promise.all([
    db.memberId(s1, 'A'), db.memberId(s1, 'B'), db.memberId(s1, 'L'), db.memberId(s1, 'R'), db.memberId(s1, 'P'), db.memberId(s2, 'C'),
  ]);

  expense = await db.rpc<string>('rpc_create_expense', [A, s1, {
    client_request_id: crid(), title: 'Pizza', amount_minor: '60000', split_method: 'equal',
    payers: [{ member_id: mA, paid_minor: '60000' }],
    participants: [mA, mB, mP].map((m) => ({ member_id: m, share_minor: '20000' })),
  }]);
  await db.rpc('rpc_update_expense', [A, expense, 1, {
    payers: [{ member_id: mA, paid_minor: '60000' }],
    participants: [mA, mB, mP].map((m) => ({ member_id: m, share_minor: '20000' })),
    title: 'Pizza night',
  }, 'rename']);
  settlement = await db.rpc<string>('rpc_record_settlement', [B, s1, { client_request_id: crid(), from_member: mB, to_member: mA, amount_minor: '20000' }]);

  await db.tx(`
    insert into public.space_invitations (space_id, code_hash, token_hash, expires_at) values ('${s1}', 'h1', 't1', now() + interval '7 days');
    insert into public.expense_comments (expense_id, member_id, body) values ('${expense}', '${mB}', 'yum');
    insert into public.expense_reactions (expense_id, member_id, emoji) values ('${expense}', '${mB}', '🍕');
    insert into public.expense_flags (expense_id, raised_by, reason) values ('${expense}', '${mB}', 'check amount');
  `);
  // L leaves properly (zero balance); R is removed by an admin (removal flow is Phase 3).
  await db.rpc('rpc_leave_space', [L, s1]);
  await db.tx(`update public.space_members set status = 'removed', left_at = now() where id = '${mR}'`);

  goal = (await db.one<{ id: string }>(user(A), `insert into public.savings_goals (user_id, name, target_minor) values ($1, 'Bike', 1500000) returning id`, [A])).id;
  await db.q(user(A), `insert into public.goal_contributions (goal_id, user_id, amount_minor) values ($1, $2, 60000)`, [goal, A]);
  await db.q(user(A), `insert into public.personal_transactions (user_id, type, amount_minor) values ($1, 'income', 500000)`, [A]);
});

const SPACE_SCOPED: [table: string, where: () => [string, unknown[]]][] = [
  ['spaces', () => ['id = $1', [s1]]],
  ['space_members', () => ['space_id = $1', [s1]]],
  ['expenses', () => ['space_id = $1', [s1]]],
  ['expense_payers', () => ['expense_id = $1', [expense]]],
  ['expense_participants', () => ['expense_id = $1', [expense]]],
  ['expense_revisions', () => ['expense_id = $1', [expense]]],
  ['expense_comments', () => ['expense_id = $1', [expense]]],
  ['expense_reactions', () => ['expense_id = $1', [expense]]],
  ['expense_flags', () => ['expense_id = $1', [expense]]],
  ['settlements', () => ['space_id = $1', [s1]]],
  ['settlement_events', () => ['settlement_id = $1', [settlement]]],
  ['member_balances', () => ['space_id = $1', [s1]]],
];

describe('reading shared data', () => {
  const who = () => ({ A: user(A), B: user(B), L: user(L), R: user(R), C: user(C), anon });
  const expected = { A: true, B: true, L: true, R: false, C: false, anon: false };

  for (const [table, where] of SPACE_SCOPED) {
    it(`${table}: members and leavers read; removed, outsiders and anon do not`, async () => {
      const [cond, params] = where();
      const result: Record<string, boolean> = {};
      for (const [name, w] of Object.entries(who())) result[name] = (await visible(w, `select 1 from public.${table} where ${cond}`, params)) > 0;
      expect(result).toEqual(expected);
    });
  }

  it('invitations are visible to admins only', async () => {
    expect(await visible(user(A), `select 1 from public.space_invitations`)).toBe(1);
    expect(await visible(user(B), `select 1 from public.space_invitations`)).toBe(0);
  });

  it('audit logs: admins see their space; members see nothing', async () => {
    expect(await visible(user(A), `select 1 from public.audit_logs where space_id = $1`, [s1])).toBeGreaterThan(0);
    expect(await visible(user(B), `select 1 from public.audit_logs`)).toBe(0);
    expect(await visible(user(C), `select 1 from public.audit_logs where space_id = $1`, [s1])).toBe(0);
  });

  it('profiles: visible to people you share a space with, not to strangers', async () => {
    expect(await visible(user(A), `select 1 from public.profiles where id = $1`, [B])).toBe(1);
    expect(await visible(user(L), `select 1 from public.profiles where id = $1`, [A])).toBe(1);
    expect(await visible(user(C), `select 1 from public.profiles where id = $1`, [A])).toBe(0);
    expect(await visible(anon, `select 1 from public.profiles`)).toBe(0);
  });

  it('the balance view cannot be used to peek into another space', async () => {
    expect(await visible(user(C), `select 1 from public.member_balances where space_id = $1`, [s1])).toBe(0);
    expect(await visible(user(A), `select 1 from public.member_balances where space_id = $1`, [s2])).toBe(0);
  });
});

describe('writing shared data directly is impossible', () => {
  const DML: [string, string][] = [
    ['expenses', `insert into public.expenses (space_id, title, amount_minor, currency, split_method, occurred_at, client_request_id) values ('S1', 'x', 1, 'INR', 'equal', now(), gen_random_uuid())`],
    ['expenses', `update public.expenses set amount_minor = 1`],
    ['expenses', `delete from public.expenses`],
    ['expense_payers', `update public.expense_payers set paid_minor = 1`],
    ['expense_participants', `delete from public.expense_participants`],
    ['settlements', `update public.settlements set status = 'confirmed', confirmed_at = now()`],
    ['space_members', `update public.space_members set role = 'owner'`],
    ['space_members', `insert into public.space_members (space_id, user_id, display_name) values ('S1', 'ME', 'me')`],
    ['spaces', `update public.spaces set name = 'pwned'`],
    ['audit_logs', `insert into public.audit_logs (entity_type, action) values ('x', 'y')`],
    ['notifications', `insert into public.notifications (user_id, type) values ('ME', 'x')`],
  ];
  for (const [table, sql] of DML) {
    it(`${table}: ${sql.split(' ')[0]} is denied for a member, an outsider and anon`, async () => {
      const s = sql.replaceAll("'S1'", `'${s1}'`).replaceAll("'ME'", `'${A}'`);
      for (const w of [user(A), user(C), anon]) await rejects(db.q(w, s), /permission denied/);
    });
  }

  it('service_role cannot bypass the write functions either', async () => {
    await rejects(db.q(service, `update public.expenses set amount_minor = 1`), /permission denied/);
    await rejects(db.q(service, `insert into public.settlements (space_id, from_member, to_member, amount_minor, currency, initiated_by, client_request_id) values ($1, $2, $3, 1, 'INR', $2, gen_random_uuid())`, [s1, mB, mA]), /permission denied/);
  });

  it('members cannot call the write functions themselves', async () => {
    await rejects(db.q(user(B), `select public.rpc_respond_settlement($1, $2, 'confirm', null)`, [A, settlement]), /permission denied/);
    await rejects(db.q(anon, `select public.rpc_create_space($1, '{"name":"x"}')`, [A]), /permission denied/);
  });
});

describe('comments, reactions and flags', () => {
  it('a member comments as themselves', async () => {
    await db.q(user(A), `insert into public.expense_comments (expense_id, member_id, body) values ($1, $2, 'mine')`, [expense, mA]);
  });
  it('nobody can comment as someone else, and leavers, removed members and outsiders cannot comment', async () => {
    await rejects(db.q(user(B), `insert into public.expense_comments (expense_id, member_id, body) values ($1, $2, 'as A')`, [expense, mA]), /row-level security/);
    await rejects(db.q(user(L), `insert into public.expense_comments (expense_id, member_id, body) values ($1, $2, 'bye')`, [expense, mL]), /row-level security/);
    await rejects(db.q(user(R), `insert into public.expense_comments (expense_id, member_id, body) values ($1, $2, 'hi')`, [expense, mR]), /row-level security/);
    await rejects(db.q(user(C), `insert into public.expense_comments (expense_id, member_id, body) values ($1, $2, 'hi')`, [expense, mC]), /row-level security/);
  });
  it('you edit and delete only your own comments', async () => {
    expect((await db.q(user(A), `update public.expense_comments set body = 'edited' where member_id = $1 returning id`, [mB])).length).toBe(0);
    expect((await db.q(user(A), `delete from public.expense_comments where member_id = $1 returning id`, [mB])).length).toBe(0);
    expect((await db.q(user(B), `update public.expense_comments set body = 'edited' where member_id = $1 returning id`, [mB])).length).toBe(1);
    await rejects(db.q(user(B), `update public.expense_comments set member_id = $1`, [mA]), /permission denied/);
  });
  it('flags can be raised but not resolved by members', async () => {
    await db.q(user(A), `insert into public.expense_flags (expense_id, raised_by, reason) values ($1, $2, 'hmm')`, [expense, mA]);
    await rejects(db.q(user(A), `update public.expense_flags set status = 'resolved', resolved_at = now()`), /permission denied/);
    await rejects(db.q(user(A), `insert into public.expense_flags (expense_id, raised_by, reason, status, resolved_at) values ($1, $2, 'x', 'resolved', now())`, [expense, mA]), /permission denied/);
  });
  it('reactions: own member only', async () => {
    await db.q(user(A), `insert into public.expense_reactions (expense_id, member_id, emoji) values ($1, $2, '👍')`, [expense, mA]);
    await rejects(db.q(user(A), `insert into public.expense_reactions (expense_id, member_id, emoji) values ($1, $2, '👎')`, [expense, mB]), /row-level security/);
  });
});

describe('profiles and notifications', () => {
  it('you update your own profile, only the allowed columns', async () => {
    expect((await db.q(user(A), `update public.profiles set display_name = 'Ayy' where id = $1 returning id`, [A])).length).toBe(1);
    expect((await db.q(user(A), `update public.profiles set display_name = 'pwned' where id = $1 returning id`, [B])).length).toBe(0);
    await rejects(db.q(user(A), `update public.profiles set deleted_at = now() where id = $1`, [A]), /permission denied/);
    await rejects(db.q(user(A), `update public.profiles set upi_vpa = 'not a vpa' where id = $1`, [A]), /check constraint/);
    await db.q(user(A), `update public.profiles set upi_vpa = 'ayy@okaxis' where id = $1`, [A]);
  });
  it('notifications are private; you may only mark them read', async () => {
    expect(await visible(user(A), `select 1 from public.notifications where user_id = $1`, [A])).toBeGreaterThan(0); // settlement recorded by B
    expect(await visible(user(B), `select 1 from public.notifications where user_id = $1`, [A])).toBe(0);
    expect((await db.q(user(A), `update public.notifications set read_at = now() where user_id = $1 returning id`, [A])).length).toBeGreaterThan(0);
    await rejects(db.q(user(A), `update public.notifications set payload = '{}'`), /permission denied/);
  });
});

describe('personal data is owner-only', () => {
  const PERSONAL = ['personal_transactions', 'savings_goals', 'goal_contributions'];
  for (const t of PERSONAL) {
    it(`${t}: owner reads; co-members, outsiders and anon do not`, async () => {
      expect(await visible(user(A), `select 1 from public.${t}`)).toBeGreaterThan(0);
      for (const w of [user(B), user(C), anon]) expect(await visible(w, `select 1 from public.${t}`)).toBe(0);
    });
  }
  it('cannot write rows for someone else', async () => {
    await rejects(db.q(user(B), `insert into public.personal_transactions (user_id, type, amount_minor) values ($1, 'expense', 100)`, [A]), /row-level security/);
    await rejects(db.q(user(B), `insert into public.goal_contributions (goal_id, user_id, amount_minor) values ($1, $2, 100)`, [goal, B]), /foreign key|row-level security/);
    expect((await db.q(user(B), `delete from public.savings_goals where id = $1 returning id`, [goal])).length).toBe(0);
  });
  it('a goal can never go below zero', async () => {
    await rejects(db.q(user(A), `insert into public.goal_contributions (goal_id, user_id, amount_minor) values ($1, $2, -60001)`, [goal, A]), 'withdrawal_exceeds_saved');
    await db.q(user(A), `insert into public.goal_contributions (goal_id, user_id, amount_minor) values ($1, $2, -60000)`, [goal, A]);
  });
  it('default categories are readable by all users but writable by none', async () => {
    expect(await visible(user(C), `select 1 from public.personal_categories where is_default`)).toBeGreaterThan(5);
    expect((await db.q(user(C), `update public.personal_categories set name = 'x' where is_default returning id`)).length).toBe(0);
    await db.q(user(C), `insert into public.personal_categories (user_id, name, kind) values ($1, 'Chai', 'expense')`, [C]);
    expect(await visible(user(A), `select 1 from public.personal_categories where name = 'Chai'`)).toBe(0);
  });
});

it('sanity: superuser sees everything (the matrix is not vacuous)', async () => {
  expect(await visible(superuser, `select 1 from public.expenses`)).toBeGreaterThan(0);
});
