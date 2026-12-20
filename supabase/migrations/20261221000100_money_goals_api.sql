-- My Money and Goals: read API plus one integrity trigger.
--
-- Accounting (architecture proposal, section 10). Nothing is copied between personal and shared
-- tables; every figure is derived here from the source rows:
--
--   tracked balance = opening + income ± adjustments − personal expenses
--                     − shared amounts I paid (+ refunds I received)
--                     − confirmed repayments I made + confirmed repayments I received
--   spending        = personal expenses + my SHARE of shared expenses (refunds reduce it)
--   receivable      = Σ my positive space balances (gross: owed by different people)
--   payable         = Σ my negative space balances (gross)
--   saved           = Σ goal contributions (withdrawals negative)
--   available       = tracked − saved
--   net position    = tracked + receivable − payable
--
-- So a repayment is never income, a goal contribution is never spending, and a ₹400 lunch where
-- my share is ₹100 counts ₹400 as cash out and ₹100 as consumption: two different measures.
--
-- All functions are SECURITY INVOKER and scoped to auth.uid(), so RLS applies.

-- A transaction's category must be a built-in one or the user's own, of the matching kind.
create or replace function private.trg_personal_category_check() returns trigger
language plpgsql set search_path = '' as $$
declare
  c public.personal_categories;
begin
  if new.category_id is null then return new; end if;
  select * into c from public.personal_categories where id = new.category_id;
  if not found or (c.user_id is not null and c.user_id <> new.user_id) then
    perform private.fail('PV400', 'invalid_category');
  end if;
  if (new.type = 'income' and c.kind <> 'income') or (new.type = 'expense' and c.kind <> 'expense')
     or new.type in ('opening_balance', 'adjustment') then
    perform private.fail('PV400', 'category_kind_mismatch');
  end if;
  return new;
end $$;
create trigger personal_transactions_category before insert or update on public.personal_transactions
  for each row execute function private.trg_personal_category_check();

-- ---------------------------------------------------------------------------------------------

create or replace function public.api_money_summary(p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with
  mine as (select m.id from public.space_members m where m.user_id = (select auth.uid())),
  personal as (
    select t.type, t.amount_minor, t.occurred_at, t.category_id
    from public.personal_transactions t
    where t.user_id = (select auth.uid()) and t.deleted_at is null
  ),
  paid as (
    select e.occurred_at, (case e.kind when 'refund' then p.paid_minor else -p.paid_minor end) as cash
    from public.expense_payers p join public.expenses e on e.id = p.expense_id
    where e.status = 'active' and p.member_id in (select id from mine)
  ),
  shares as (
    select e.occurred_at, e.category, (case e.kind when 'refund' then -x.share_minor else x.share_minor end) as amount
    from public.expense_participants x join public.expenses e on e.id = x.expense_id
    where e.status = 'active' and x.member_id in (select id from mine)
  ),
  repayments as (
    select (case when s.from_member in (select id from mine) then -s.amount_minor else s.amount_minor end) as cash
    from public.settlements s
    where s.status = 'confirmed' and (s.from_member in (select id from mine) or s.to_member in (select id from mine))
  ),
  balances as (select b.balance_minor from public.member_balances b where b.member_id in (select id from mine)),
  figures as (
    select
      coalesce((select sum(case type when 'expense' then -amount_minor else amount_minor end) from personal), 0)
        + coalesce((select sum(cash) from paid), 0)
        + coalesce((select sum(cash) from repayments), 0) as tracked,
      coalesce((select sum(amount_minor) from personal where type = 'income' and occurred_at >= p_from and occurred_at < p_to), 0) as income,
      coalesce((select sum(amount_minor) from personal where type = 'expense' and occurred_at >= p_from and occurred_at < p_to), 0)
        + coalesce((select sum(amount) from shares where occurred_at >= p_from and occurred_at < p_to), 0) as spending,
      coalesce((select sum(balance_minor) from balances where balance_minor > 0), 0) as receivable,
      coalesce((select -sum(balance_minor) from balances where balance_minor < 0), 0) as payable,
      coalesce((select sum(c.amount_minor) from public.goal_contributions c where c.user_id = (select auth.uid())), 0) as saved
  ),
  by_category as (
    -- Personal and shared spending in the period, merged on the shared category list.
    select key, sum(amount) as amount from (
      select coalesce(lower(pc.name), 'other') as key, p.amount_minor as amount
      from personal p left join public.personal_categories pc on pc.id = p.category_id
      where p.type = 'expense' and p.occurred_at >= p_from and p.occurred_at < p_to
      union all
      select category, amount from shares where occurred_at >= p_from and occurred_at < p_to
    ) u group by key having sum(amount) <> 0
  )
  select jsonb_build_object(
    'tracked_minor', tracked::text,
    'income_minor', income::text,
    'spending_minor', spending::text,
    'receivable_minor', receivable::text,
    'payable_minor', payable::text,
    'saved_minor', saved::text,
    'available_minor', (tracked - saved)::text,
    'net_position_minor', (tracked + receivable - payable)::text,
    'has_opening_balance', exists (select 1 from personal where type = 'opening_balance'),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'amount_minor', amount::text) order by amount desc) from by_category), '[]')
  )
  from figures;
$$;

-- Everything that moved my money, newest first: personal entries, shared expenses I was on,
-- confirmed repayments, and goal contributions. Keyset pagination on occurred_at.
create or replace function public.api_money_activity(p_before timestamptz default null, p_limit int default 30)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with
  mine as (select m.id, m.space_id from public.space_members m where m.user_id = (select auth.uid())),
  items as (
    select t.occurred_at, jsonb_build_object(
      'kind', 'personal', 'id', t.id, 'type', t.type, 'amount_minor', t.amount_minor::text,
      'category_id', t.category_id, 'category', (select lower(c.name) from public.personal_categories c where c.id = t.category_id),
      'category_name', (select c.name from public.personal_categories c where c.id = t.category_id),
      'note', t.note, 'intent_tag', t.intent_tag, 'occurred_at', t.occurred_at) as item
    from public.personal_transactions t
    where t.user_id = (select auth.uid()) and t.deleted_at is null
    union all
    select e.occurred_at, jsonb_build_object(
      'kind', 'shared', 'id', e.id, 'space_id', e.space_id, 'space_name', s.name, 'title', e.title, 'category', e.category,
      'expense_kind', e.kind,
      'paid_minor', coalesce((select sum(p.paid_minor) from public.expense_payers p where p.expense_id = e.id and p.member_id in (select id from mine)), 0)::text,
      'share_minor', coalesce((select sum(x.share_minor) from public.expense_participants x where x.expense_id = e.id and x.member_id in (select id from mine)), 0)::text,
      'occurred_at', e.occurred_at)
    from public.expenses e join public.spaces s on s.id = e.space_id
    where e.status = 'active' and e.space_id in (select space_id from mine)
      and (exists (select 1 from public.expense_payers p where p.expense_id = e.id and p.member_id in (select id from mine))
        or exists (select 1 from public.expense_participants x where x.expense_id = e.id and x.member_id in (select id from mine)))
    union all
    select st.occurred_at, jsonb_build_object(
      'kind', 'settlement', 'id', st.id, 'space_id', st.space_id, 'space_name', s.name,
      'direction', case when st.from_member in (select id from mine) then 'out' else 'in' end,
      'counterparty', (select m.display_name from public.space_members m
                       where m.id = case when st.from_member in (select id from mine) then st.to_member else st.from_member end),
      'amount_minor', st.amount_minor::text, 'occurred_at', st.occurred_at)
    from public.settlements st join public.spaces s on s.id = st.space_id
    where st.status = 'confirmed' and (st.from_member in (select id from mine) or st.to_member in (select id from mine))
    union all
    select c.occurred_at, jsonb_build_object(
      'kind', 'goal', 'id', c.id, 'goal_id', c.goal_id, 'goal_name', g.name, 'amount_minor', c.amount_minor::text,
      'source', c.source, 'occurred_at', c.occurred_at)
    from public.goal_contributions c join public.savings_goals g on g.id = c.goal_id
    where c.user_id = (select auth.uid())
  )
  select coalesce(jsonb_agg(item order by occurred_at desc), '[]')
  from (select * from items where p_before is null or occurred_at < p_before
        order by occurred_at desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) page;
$$;

create or replace function public.api_personal_categories() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'icon', icon, 'kind', kind, 'is_default', is_default)
                            order by is_default desc, name), '[]')
  from public.personal_categories;
$$;

create or replace function public.api_goals() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', g.id, 'name', g.name, 'target_minor', g.target_minor::text, 'currency', g.currency,
           'saved_minor', coalesce((select sum(c.amount_minor) from public.goal_contributions c where c.goal_id = g.id), 0)::text,
           'deadline', g.deadline, 'description', g.description, 'status', g.status, 'created_at', g.created_at,
           'completed_at', g.completed_at)
         order by (g.status = 'active') desc, g.deadline nulls last, g.created_at), '[]')
  from public.savings_goals g where g.user_id = (select auth.uid());
$$;

create or replace function public.api_goal(p_goal uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', g.id, 'name', g.name, 'target_minor', g.target_minor::text, 'currency', g.currency,
    'saved_minor', coalesce((select sum(c.amount_minor) from public.goal_contributions c where c.goal_id = g.id), 0)::text,
    'deadline', g.deadline, 'description', g.description, 'status', g.status, 'created_at', g.created_at, 'completed_at', g.completed_at,
    'contributions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'amount_minor', c.amount_minor::text, 'source', c.source,
                                                                   'occurred_at', c.occurred_at) order by c.occurred_at desc)
                               from public.goal_contributions c where c.goal_id = g.id), '[]'))
  from public.savings_goals g where g.id = p_goal and g.user_id = (select auth.uid());
$$;

revoke execute on function
  public.api_money_summary(timestamptz, timestamptz), public.api_money_activity(timestamptz, int),
  public.api_personal_categories(), public.api_goals(), public.api_goal(uuid)
  from public, anon;
grant execute on function
  public.api_money_summary(timestamptz, timestamptz), public.api_money_activity(timestamptz, int),
  public.api_personal_categories(), public.api_goals(), public.api_goal(uuid)
  to authenticated;
