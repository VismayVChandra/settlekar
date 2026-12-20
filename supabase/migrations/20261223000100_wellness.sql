-- Phase 6: wishlist with cooling-off, intent insights, challenges.
-- All owner-only and SECURITY INVOKER: everything runs as the signed-in user under RLS.

-- ---------------------------------------------------------------------------------------------
-- Wishlist
-- ---------------------------------------------------------------------------------------------

alter table public.wishlist_items add column resolved_at timestamptz;
alter table public.wishlist_items add column personal_txn_id uuid references public.personal_transactions (id) on delete set null;
alter table public.wishlist_items add constraint wishlist_resolved_consistent check ((status = 'waiting') = (resolved_at is null));

-- Decide on a wishlist item, in one transaction.
-- p: { item_id, action: buy | goal | drop, amount_minor? (buy: what it really cost; defaults to the
--      estimate), category_id?, client_request_id }
--   buy  → a personal expense (intent 'planned': it went through a cooling-off), item marked bought
--   goal → a savings goal for the estimated price, item linked to it
--   drop → item marked dropped
-- Returns the new goal id for 'goal', otherwise the item id.
create or replace function public.user_wishlist_resolve(p jsonb) returns uuid
language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  w public.wishlist_items;
  v_action text := p ->> 'action';
  v_amount bigint;
  v_txn uuid;
  v_goal uuid;
begin
  if v_user is null then perform private.fail('PV403', 'not_authenticated'); end if;
  select * into w from public.wishlist_items where id = (p ->> 'item_id')::uuid and user_id = v_user for update;
  if not found then perform private.fail('PV404', 'wishlist_item_not_found'); end if;
  if w.status <> 'waiting' then perform private.fail('PV409', 'wishlist_item_resolved', w.status); end if;

  if v_action = 'buy' then
    v_amount := coalesce((p ->> 'amount_minor')::bigint, w.est_price_minor);
    if v_amount is null or v_amount <= 0 then perform private.fail('PV400', 'amount_not_positive'); end if;
    insert into public.personal_transactions (user_id, type, amount_minor, category_id, note, intent_tag, client_request_id)
    values (v_user, 'expense', v_amount, (p ->> 'category_id')::uuid, w.name, 'planned', (p ->> 'client_request_id')::uuid)
    returning id into v_txn;
    update public.wishlist_items set status = 'bought', resolved_at = now(), personal_txn_id = v_txn where id = w.id;
    return w.id;
  elsif v_action = 'goal' then
    if w.est_price_minor is null then perform private.fail('PV400', 'price_needed_for_goal'); end if;
    insert into public.savings_goals (user_id, name, target_minor, deadline, description)
    values (v_user, w.name, w.est_price_minor, w.target_date, w.description)
    returning id into v_goal;
    update public.wishlist_items set status = 'moved_to_goal', resolved_at = now(), goal_id = v_goal where id = w.id;
    return v_goal;
  elsif v_action = 'drop' then
    update public.wishlist_items set status = 'dropped', resolved_at = now() where id = w.id;
    return w.id;
  end if;
  perform private.fail('PV400', 'invalid_action');
  return null;
end $$;

create or replace function public.api_wishlist() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', w.id, 'name', w.name, 'est_price_minor', w.est_price_minor::text, 'priority', w.priority,
           'description', w.description, 'target_date', w.target_date, 'cooling_off_ends_at', w.cooling_off_ends_at,
           'status', w.status, 'goal_id', w.goal_id, 'resolved_at', w.resolved_at, 'created_at', w.created_at,
           'ready', w.cooling_off_ends_at is null or w.cooling_off_ends_at <= now())
         order by (w.status = 'waiting') desc, w.cooling_off_ends_at nulls first, w.created_at desc), '[]')
  from public.wishlist_items w where w.user_id = (select auth.uid());
$$;

-- ---------------------------------------------------------------------------------------------
-- Intent insights: personal expenses by intent tag, this period vs the one just before it.
-- ---------------------------------------------------------------------------------------------

create or replace function public.api_intent_breakdown(p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with
  tags(tag) as (values ('necessary'), ('planned'), ('unplanned'), ('impulse'), ('untagged')),
  spends as (
    select coalesce(t.intent_tag, 'untagged') as tag, t.amount_minor, t.occurred_at
    from public.personal_transactions t
    where t.user_id = (select auth.uid()) and t.deleted_at is null and t.type = 'expense'
      and t.occurred_at >= p_from - (p_to - p_from) and t.occurred_at < p_to
  )
  select jsonb_agg(jsonb_build_object(
           'tag', g.tag,
           'amount_minor', coalesce((select sum(amount_minor) from spends s where s.tag = g.tag and s.occurred_at >= p_from), 0)::text,
           'count', (select count(*) from spends s where s.tag = g.tag and s.occurred_at >= p_from),
           'previous_minor', coalesce((select sum(amount_minor) from spends s where s.tag = g.tag and s.occurred_at < p_from), 0)::text))
  from tags g;
$$;

-- ---------------------------------------------------------------------------------------------
-- Challenges. Progress is derived from real data every time it's read; only "abandoned" is stored.
-- ---------------------------------------------------------------------------------------------

create or replace function private.trg_challenge_valid() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_days int := new.ends_on - new.starts_on + 1;
begin
  if v_days > 92 then perform private.fail('PV400', 'challenge_too_long'); end if;
  if new.template = 'no_spend_days' then
    if coalesce((new.params ->> 'target_days')::int, 0) not between 1 and v_days then
      perform private.fail('PV400', 'challenge_target_invalid');
    end if;
  elsif new.template = 'category_cap' then
    if (new.params ->> 'category') not in ('food', 'transport', 'shopping', 'entertainment', 'education', 'stay', 'other')
       or coalesce((new.params ->> 'cap_minor')::bigint, 0) <= 0 then
      perform private.fail('PV400', 'challenge_target_invalid');
    end if;
  elsif new.template = 'save_amount' then
    if coalesce((new.params ->> 'target_minor')::bigint, 0) <= 0 then
      perform private.fail('PV400', 'challenge_target_invalid');
    end if;
  else
    perform private.fail('PV400', 'challenge_template_invalid');
  end if;
  if tg_op = 'UPDATE' and (new.template, new.params, new.starts_on, new.ends_on) is distinct from (old.template, old.params, old.starts_on, old.ends_on) then
    perform private.fail('PV409', 'challenge_locked'); -- terms are fixed once started; abandon and start another
  end if;
  return new;
end $$;
create trigger personal_challenges_valid before insert or update on public.personal_challenges
  for each row execute function private.trg_challenge_valid();

-- Days are the viewer's local days (p_tz). "Spending" for challenges means personal expenses plus
-- my share of shared expenses; goal contributions and repayments are not spending.
create or replace function public.api_challenges(p_tz text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with
  today as (select (now() at time zone p_tz)::date as d),
  mine as (select m.id from public.space_members m where m.user_id = (select auth.uid())),
  spend as (
    select (t.occurred_at at time zone p_tz)::date as day, coalesce(lower(pc.name), 'other') as category, t.amount_minor as amount
    from public.personal_transactions t left join public.personal_categories pc on pc.id = t.category_id
    where t.user_id = (select auth.uid()) and t.deleted_at is null and t.type = 'expense'
    union all
    select (e.occurred_at at time zone p_tz)::date, e.category, (case e.kind when 'refund' then -x.share_minor else x.share_minor end)
    from public.expense_participants x join public.expenses e on e.id = x.expense_id
    where e.status = 'active' and x.member_id in (select id from mine) and x.share_minor > 0
  ),
  calc as (
    select c.*,
      (select d from today) as today,
      case c.template
        when 'no_spend_days' then
          -- no-spend days so far: elapsed days (through today) minus days with any spending
          (greatest(0, least((select d from today), c.ends_on) - c.starts_on + 1)
           - (select count(distinct s.day) from spend s where s.day between c.starts_on and least((select d from today), c.ends_on) and s.amount > 0))::bigint
        when 'category_cap' then
          coalesce((select sum(s.amount) from spend s where s.day between c.starts_on and c.ends_on and s.category = c.params ->> 'category'), 0)
        when 'save_amount' then
          coalesce((select sum(g.amount_minor) from public.goal_contributions g
                    where g.user_id = c.user_id and (g.occurred_at at time zone p_tz)::date between c.starts_on and c.ends_on), 0)
      end as value,
      case c.template
        when 'no_spend_days' then (c.params ->> 'target_days')::bigint
        when 'category_cap' then (c.params ->> 'cap_minor')::bigint
        when 'save_amount' then (c.params ->> 'target_minor')::bigint
      end as target
    from public.personal_challenges c where c.user_id = (select auth.uid())
  ),
  judged as (
    select calc.*,
      greatest(0, ends_on - today) as days_left,
      case
        when status = 'abandoned' then 'abandoned'
        when today < starts_on then 'upcoming'
        when template = 'category_cap' and value > target then 'failed'
        when template = 'save_amount' and value >= target then 'completed'
        when template = 'no_spend_days' and value >= target then 'completed'
        when template = 'no_spend_days' and value + greatest(0, ends_on - today) < target then 'failed'
        when today > ends_on then case when template = 'category_cap' then 'completed' else 'failed' end
        else 'active'
      end as live_status
    from calc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'template', template, 'params', params, 'starts_on', starts_on, 'ends_on', ends_on,
           'status', live_status, 'days_left', days_left,
           'value_minor', case when template = 'no_spend_days' then null else value::text end,
           'target_minor', case when template = 'no_spend_days' then null else target::text end,
           'value_days', case when template = 'no_spend_days' then value end,
           'target_days', case when template = 'no_spend_days' then target end)
         order by (live_status in ('active', 'upcoming')) desc, ends_on desc, created_at desc), '[]')
  from judged;
$$;

revoke execute on function
  public.user_wishlist_resolve(jsonb), public.api_wishlist(), public.api_intent_breakdown(timestamptz, timestamptz), public.api_challenges(text)
  from public, anon;
grant execute on function
  public.user_wishlist_resolve(jsonb), public.api_wishlist(), public.api_intent_breakdown(timestamptz, timestamptz), public.api_challenges(text)
  to authenticated;
