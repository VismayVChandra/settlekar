-- Phase 5: trip details, item-wise expense detail, Spend With Purpose, monthly figures.

-- ---------------------------------------------------------------------------------------------
-- Trips
-- ---------------------------------------------------------------------------------------------

-- p: { name?, description?, trip?: { destination?, start_date?, end_date?, budget_minor? } }
-- `trip` is only accepted for trip spaces; missing trip fields keep their current values.
create or replace function public.rpc_update_space(p_actor uuid, p_space uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.space_members := private.actor_member(p_actor, p_space);
  v_before jsonb;
  t jsonb := p -> 'trip';
begin
  if m.role not in ('owner', 'admin') then perform private.fail('PV403', 'admin_only'); end if;
  if t is not null and (select type from public.spaces where id = p_space) <> 'trip' then
    perform private.fail('PV400', 'trip_details_need_trip_space');
  end if;
  select to_jsonb(s) || jsonb_build_object('trip', (select to_jsonb(td) from public.trip_details td where td.space_id = s.id))
    into v_before from public.spaces s where id = p_space;

  update public.spaces set
    name        = coalesce(p ->> 'name', name),
    description = case when p ? 'description' then p ->> 'description' else description end
  where id = p_space;

  if t is not null then
    insert into public.trip_details (space_id, destination, start_date, end_date, budget_minor)
    values (p_space, t ->> 'destination', (t ->> 'start_date')::date, (t ->> 'end_date')::date, (t ->> 'budget_minor')::bigint)
    on conflict (space_id) do update set
      destination  = case when t ? 'destination' then excluded.destination else trip_details.destination end,
      start_date   = case when t ? 'start_date' then excluded.start_date else trip_details.start_date end,
      end_date     = case when t ? 'end_date' then excluded.end_date else trip_details.end_date end,
      budget_minor = case when t ? 'budget_minor' then excluded.budget_minor else trip_details.budget_minor end;
  end if;

  perform private.audit(p_actor, p_space, 'space', p_space, 'update', v_before,
    (select to_jsonb(s) || jsonb_build_object('trip', (select to_jsonb(td) from public.trip_details td where td.space_id = s.id))
     from public.spaces s where id = p_space));
end $$;

-- Trip dashboard. Days are bucketed in the viewer's time zone (p_tz, e.g. 'Asia/Kolkata').
create or replace function public.api_trip_summary(p_space uuid, p_tz text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with ex as (
    select e.id, e.category, e.occurred_at,
           (case e.kind when 'refund' then -e.amount_minor else e.amount_minor end) as amount
    from public.expenses e where e.space_id = p_space and e.status = 'active'
  )
  select jsonb_build_object(
    'trip', (select jsonb_build_object('destination', td.destination, 'start_date', td.start_date, 'end_date', td.end_date,
                                       'budget_minor', td.budget_minor::text)
             from public.trip_details td where td.space_id = s.id),
    'total_minor', coalesce((select sum(amount) from ex), 0)::text,
    'expense_count', (select count(*) from ex),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('key', category, 'amount_minor', total::text) order by total desc)
                             from (select category, sum(amount) as total from ex group by category having sum(amount) <> 0) c), '[]'),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'amount_minor', total::text) order by day)
                        from (select (occurred_at at time zone p_tz)::date as day, sum(amount) as total from ex group by 1) d), '[]'),
    'by_member', coalesce((
      select jsonb_agg(jsonb_build_object('member_id', m.id, 'paid_minor', paid::text, 'share_minor', share::text) order by share desc)
      from (
        select m.id,
          coalesce((select sum(case e.kind when 'refund' then -p.paid_minor else p.paid_minor end)
                    from public.expense_payers p join public.expenses e on e.id = p.expense_id
                    where p.member_id = m.id and e.status = 'active'), 0) as paid,
          coalesce((select sum(case e.kind when 'refund' then -x.share_minor else x.share_minor end)
                    from public.expense_participants x join public.expenses e on e.id = x.expense_id
                    where x.member_id = m.id and e.status = 'active'), 0) as share
        from public.space_members m where m.space_id = s.id
      ) m where paid <> 0 or share <> 0), '[]')
  )
  from public.spaces s where s.id = p_space;
$$;

-- ---------------------------------------------------------------------------------------------
-- Item-wise expenses: the expense detail now carries items and charges, so the form can edit them.
-- ---------------------------------------------------------------------------------------------

create or replace function public.api_expense(p_expense uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.expense_card(e) || jsonb_build_object(
    'space_id', e.space_id,
    'client_request_id', e.client_request_id, -- seeds rounding when the expense is edited
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                         'id', i.id, 'name', i.name, 'amount_minor', i.amount_minor::text, 'position', i.position,
                         'assignees', coalesce((select jsonb_agg(jsonb_build_object('member_id', a.member_id, 'weight', a.weight))
                                                from public.expense_item_assignees a where a.item_id = i.id), '[]'))
                       order by i.position, i.name)
                       from public.expense_items i where i.expense_id = e.id), '[]'),
    'charges', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'amount_minor', c.amount_minor::text,
                                                             'allocation', c.allocation) order by c.kind)
                         from public.expense_charges c where c.expense_id = e.id), '[]'),
    'revisions', coalesce((select jsonb_agg(jsonb_build_object('revision', r.revision, 'reason', r.reason, 'changed_at', r.changed_at,
                                                               'changed_by', r.changed_by, 'title', r.snapshot ->> 'title',
                                                               'amount_minor', r.snapshot ->> 'amount_minor', 'status', r.snapshot ->> 'status')
                                            order by r.revision desc)
                           from public.expense_revisions r where r.expense_id = e.id), '[]'),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'member_id', c.member_id, 'body', c.body, 'created_at', c.created_at)
                                           order by c.created_at)
                          from public.expense_comments c where c.expense_id = e.id), '[]'),
    'flags', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'raised_by', f.raised_by, 'reason', f.reason, 'status', f.status, 'created_at', f.created_at)
                                        order by f.created_at desc)
                       from public.expense_flags f where f.expense_id = e.id), '[]'),
    'reactions', coalesce((select jsonb_agg(jsonb_build_object('member_id', x.member_id, 'emoji', x.emoji))
                           from public.expense_reactions x where x.expense_id = e.id), '[]')
  )
  from public.expenses e where e.id = p_expense;
$$;

-- Items and charges must add up to the expense (checked at commit, alongside payers/shares).
create or replace function private.assert_items_consistent(p_expense uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_items bigint;
  v_charges bigint;
  v_amount bigint;
  v_has_items boolean;
begin
  select amount_minor into v_amount from public.expenses where id = p_expense;
  if not found then return; end if;
  select exists (select 1 from public.expense_items where expense_id = p_expense) into v_has_items;
  if not v_has_items then
    if exists (select 1 from public.expense_charges where expense_id = p_expense) then
      perform private.fail('PV400', 'charges_need_items');
    end if;
    return;
  end if;
  select coalesce(sum(amount_minor), 0) into v_items from public.expense_items where expense_id = p_expense;
  select coalesce(sum(amount_minor), 0) into v_charges from public.expense_charges where expense_id = p_expense;
  if v_items + v_charges <> v_amount then
    perform private.fail('PV400', 'items_total_mismatch', format('%s items + %s charges vs %s', v_items, v_charges, v_amount));
  end if;
  if exists (select 1 from public.expense_items i where i.expense_id = p_expense
             and not exists (select 1 from public.expense_item_assignees a where a.item_id = i.id)) then
    perform private.fail('PV400', 'item_needs_assignee');
  end if;
end $$;

create or replace function private.trg_items_consistent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'expense_item_assignees' then
    perform private.assert_items_consistent((select expense_id from public.expense_items where id = coalesce(new.item_id, old.item_id)));
  elsif tg_table_name = 'expenses' then
    perform private.assert_items_consistent(coalesce(new.id, old.id));
  else
    perform private.assert_items_consistent(coalesce(new.expense_id, old.expense_id));
  end if;
  return null;
end $$;

create constraint trigger expense_items_consistent after insert or update or delete on public.expense_items
  deferrable initially deferred for each row execute function private.trg_items_consistent();
create constraint trigger expense_charges_consistent after insert or update or delete on public.expense_charges
  deferrable initially deferred for each row execute function private.trg_items_consistent();
create constraint trigger expenses_items_consistent after update on public.expenses
  deferrable initially deferred for each row execute function private.trg_items_consistent();

-- ---------------------------------------------------------------------------------------------
-- Spend With Purpose
-- ---------------------------------------------------------------------------------------------

alter table public.spending_decisions add column client_request_id uuid;
alter table public.spending_decisions add constraint spending_decisions_request_unique unique (user_id, client_request_id);
alter table public.goal_contributions add constraint goal_contributions_decision_fk
  foreign key (decision_id) references public.spending_decisions (id) on delete set null;

-- Record a "before you spend" decision in one transaction, as the signed-in user (RLS applies).
-- p: { client_request_id, amount_minor, description?, outcome: spent|redirected|partial|skipped,
--      redirected_minor? (partial only), goal_id? (redirected/partial), category_id? }
--
--   spent       → a personal expense for the full amount
--   redirected  → a goal contribution for the full amount, nothing spent
--   partial     → a contribution for redirected_minor, an expense for the rest
--   skipped     → logged only. It never raises saved money (the money simply wasn't spent).
create or replace function public.user_spend_decision(p jsonb) returns uuid
language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_crid uuid := (p ->> 'client_request_id')::uuid;
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_outcome text := p ->> 'outcome';
  v_goal uuid := (p ->> 'goal_id')::uuid;
  v_redirect bigint;
  v_spend bigint;
  v_id uuid;
  v_txn uuid;
begin
  if v_user is null then perform private.fail('PV403', 'not_authenticated'); end if;
  if v_crid is null then perform private.fail('PV400', 'client_request_id_required'); end if;
  select id into v_id from public.spending_decisions where user_id = v_user and client_request_id = v_crid;
  if found then return v_id; end if; -- retry or double tap

  if v_amount is null or v_amount <= 0 then perform private.fail('PV400', 'amount_not_positive'); end if;
  v_redirect := case v_outcome
    when 'redirected' then v_amount
    when 'partial' then coalesce((p ->> 'redirected_minor')::bigint, 0)
    when 'spent' then 0 when 'skipped' then 0
    else null end;
  if v_redirect is null then perform private.fail('PV400', 'invalid_outcome'); end if;
  if v_outcome = 'partial' and (v_redirect <= 0 or v_redirect >= v_amount) then
    perform private.fail('PV400', 'partial_amount_invalid');
  end if;
  v_spend := case v_outcome when 'spent' then v_amount when 'partial' then v_amount - v_redirect else 0 end;
  if v_redirect > 0 and not exists (select 1 from public.savings_goals where id = v_goal and user_id = v_user and status = 'active') then
    perform private.fail('PV400', 'goal_required');
  end if;

  insert into public.spending_decisions (user_id, amount_minor, description, outcome, redirected_minor, goal_id, client_request_id)
  values (v_user, v_amount, p ->> 'description', v_outcome, v_redirect, case when v_redirect > 0 then v_goal end, v_crid)
  returning id into v_id;

  if v_redirect > 0 then
    insert into public.goal_contributions (goal_id, user_id, amount_minor, source, decision_id, client_request_id)
    values (v_goal, v_user, v_redirect, 'spend_with_purpose', v_id, v_crid);
  end if;
  if v_spend > 0 then
    insert into public.personal_transactions (user_id, type, amount_minor, category_id, note, intent_tag, client_request_id)
    values (v_user, 'expense', v_spend, (p ->> 'category_id')::uuid, p ->> 'description', 'planned', v_crid)
    returning id into v_txn;
    update public.spending_decisions set personal_txn_id = v_txn where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function public.api_spend_decisions(p_limit int default 20) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'redirected_minor', coalesce((select sum(redirected_minor) from public.spending_decisions where user_id = (select auth.uid())), 0)::text,
    'skipped_minor', coalesce((select sum(amount_minor) from public.spending_decisions where user_id = (select auth.uid()) and outcome = 'skipped'), 0)::text,
    'count', (select count(*) from public.spending_decisions where user_id = (select auth.uid())),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'amount_minor', d.amount_minor::text, 'description', d.description, 'outcome', d.outcome,
                                          'redirected_minor', d.redirected_minor::text, 'goal_name', g.name, 'created_at', d.created_at)
                       order by d.created_at desc)
      from (select * from public.spending_decisions where user_id = (select auth.uid())
            order by created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100)) d
      left join public.savings_goals g on g.id = d.goal_id), '[]'));
$$;

-- ---------------------------------------------------------------------------------------------
-- Monthly income and spending for charts (months in the viewer's time zone)
-- ---------------------------------------------------------------------------------------------

create or replace function public.api_money_monthly(p_months int, p_tz text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with
  bounds as (select date_trunc('month', now() at time zone p_tz) as this_month),
  months as (
    select (b.this_month - make_interval(months => n))::date as month
    from bounds b, generate_series(0, least(greatest(coalesce(p_months, 6), 1), 24) - 1) n
  ),
  mine as (select m.id from public.space_members m where m.user_id = (select auth.uid())),
  flows as (
    select date_trunc('month', t.occurred_at at time zone p_tz)::date as month,
           case when t.type = 'income' then t.amount_minor else 0 end as income,
           case when t.type = 'expense' then t.amount_minor else 0 end as spending
    from public.personal_transactions t where t.user_id = (select auth.uid()) and t.deleted_at is null
    union all
    select date_trunc('month', e.occurred_at at time zone p_tz)::date, 0,
           case e.kind when 'refund' then -x.share_minor else x.share_minor end
    from public.expense_participants x join public.expenses e on e.id = x.expense_id
    where e.status = 'active' and x.member_id in (select id from mine)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'month', to_char(m.month, 'YYYY-MM'),
           'income_minor', coalesce((select sum(income) from flows f where f.month = m.month), 0)::text,
           'spending_minor', coalesce((select sum(spending) from flows f where f.month = m.month), 0)::text)
         order by m.month), '[]')
  from months m;
$$;

revoke execute on function
  public.api_trip_summary(uuid, text), public.api_expense(uuid), public.user_spend_decision(jsonb),
  public.api_spend_decisions(int), public.api_money_monthly(int, text)
  from public, anon;
grant execute on function
  public.api_trip_summary(uuid, text), public.api_expense(uuid), public.user_spend_decision(jsonb),
  public.api_spend_decisions(int), public.api_money_monthly(int, text)
  to authenticated;
grant execute on function public.rpc_update_space(uuid, uuid, jsonb) to service_role;
revoke execute on function public.rpc_update_space(uuid, uuid, jsonb) from public, anon, authenticated;
