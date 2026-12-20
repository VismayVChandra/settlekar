import { beforeAll, describe, expect, it } from 'vitest';
import { TestDb, superuser } from './support/db.js';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});

const MONEY_TABLES = [
  'expenses', 'expense_payers', 'expense_participants', 'expense_items', 'expense_item_assignees',
  'expense_charges', 'expense_revisions', 'settlements', 'settlement_events', 'space_members', 'audit_logs',
];

describe('schema hygiene', () => {
  it('every public table has RLS enabled', async () => {
    const rows = await db.q<{ relname: string }>(superuser,
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it('anon has no privileges on any public table or view', async () => {
    const rows = await db.q<{ table_name: string; privilege_type: string }>(superuser,
      `select table_name, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and grantee = 'anon'`);
    expect(rows).toEqual([]);
  });

  it('nobody but the owner can insert, update or delete money tables', async () => {
    const rows = await db.q<{ grantee: string; table_name: string; privilege_type: string }>(superuser,
      `select grantee, table_name, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and table_name = any ($1)
         and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
         and grantee in ('anon', 'authenticated', 'service_role')`, [MONEY_TABLES]);
    expect(rows).toEqual([]);
  });

  it('write functions are executable by service_role only', async () => {
    const rows = await db.q<{ proname: string; anon: boolean; auth: boolean; svc: boolean }>(superuser,
      `select p.proname,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('service_role', p.oid, 'execute') as svc
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'rpc\\_%'`);
    expect(rows.length).toBeGreaterThanOrEqual(16);
    for (const r of rows) expect({ fn: r.proname, anon: r.anon, auth: r.auth, svc: r.svc }).toEqual({ fn: r.proname, anon: false, auth: false, svc: true });
  });

  it('anon can execute no public function; signed-in users only the api_* read functions', async () => {
    const rows = await db.q<{ proname: string; anon: boolean; auth: boolean; invoker: boolean }>(superuser,
      `select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth, not p.prosecdef as invoker
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`);
    expect(rows.filter((r) => r.anon).map((r) => r.proname)).toEqual([]);
    const callable = rows.filter((r) => r.auth);
    expect(callable.map((r) => r.proname).sort()).toEqual([
      'api_expense', 'api_goal', 'api_goals', 'api_invitations', 'api_me', 'api_money_activity', 'api_money_monthly', 'api_money_summary',
      'api_my_notifications', 'api_my_spaces', 'api_personal_categories', 'api_space', 'api_space_feed', 'api_space_settlements',
      'api_challenges', 'api_intent_breakdown', 'api_spend_decisions', 'api_trip_summary', 'api_wishlist',
      // writes, but only to the caller's own rows, under RLS
      'user_spend_decision', 'user_wishlist_resolve',
    ].sort());
    // Read functions must run as the caller so RLS applies; a security definer here would leak.
    expect(callable.filter((r) => !r.invoker).map((r) => r.proname)).toEqual([]);
  });

  it('security definer functions all pin search_path', async () => {
    const rows = await db.q<{ proname: string }>(superuser,
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private') and p.prosecdef
         and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`);
    expect(rows).toEqual([]);
  });

  it('balance views run with the caller’s permissions', async () => {
    const rows = await db.q<{ relname: string; opts: string[] | null }>(superuser,
      `select relname, reloptions as opts from pg_class where relname in ('member_balances', 'space_balance_violations')`);
    for (const r of rows) expect(r.opts).toContain('security_invoker=true');
  });
});
