-- Transactional write functions. Callable by service_role only (the Edge Functions), which
-- authenticate the user and pass their id as p_actor. Shares arrive pre-computed by the shared
-- TypeScript `money` package; the database enforces sums, membership and ownership.
--
-- Money in JSON payloads must be sent as strings ("12345"), never as JSON numbers: JS numbers
-- lose precision above 2^53.

-- ---------------------------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------------------------

-- The actor's active membership in an active space, or a PV403.
create or replace function private.actor_member(p_actor uuid, p_space uuid) returns public.space_members
language plpgsql stable security definer set search_path = '' as $$
declare
  m public.space_members;
begin
  if p_actor is null then perform private.fail('PV403', 'not_authenticated'); end if;
  select * into m from public.space_members where space_id = p_space and user_id = p_actor and status = 'active';
  if not found then perform private.fail('PV403', 'not_a_member'); end if;
  if (select status from public.spaces where id = p_space) <> 'active' then
    perform private.fail('PV409', 'space_archived');
  end if;
  return m;
end $$;

create or replace function private.member_users(p_members uuid[]) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct user_id) filter (where user_id is not null), '{}')
  from public.space_members where id = any (p_members);
$$;

create or replace function private.expense_member_ids(p_expense uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct member_id), '{}') from (
    select member_id from public.expense_payers where expense_id = p_expense
    union select member_id from public.expense_participants where expense_id = p_expense) t;
$$;

create or replace function private.expense_snapshot(p_expense uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(e)
    || jsonb_build_object(
         'payers', coalesce((select jsonb_agg(jsonb_build_object('member_id', member_id, 'paid_minor', paid_minor::text) order by member_id)
                             from public.expense_payers where expense_id = e.id), '[]'),
         'participants', coalesce((select jsonb_agg(jsonb_build_object('member_id', member_id, 'share_minor', share_minor::text, 'split_input', split_input) order by member_id)
                                   from public.expense_participants where expense_id = e.id), '[]'),
         'items', coalesce((select jsonb_agg(to_jsonb(i) || jsonb_build_object('assignees',
                              coalesce((select jsonb_agg(to_jsonb(a)) from public.expense_item_assignees a where a.item_id = i.id), '[]'))
                              order by i.position)
                            from public.expense_items i where i.expense_id = e.id), '[]'),
         'charges', coalesce((select jsonb_agg(to_jsonb(c)) from public.expense_charges c where c.expense_id = e.id), '[]'))
  from public.expenses e where e.id = p_expense;
$$;

-- Insert payers, participants, items and charges from a payload.
create or replace function private.write_expense_lines(p_expense uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_item_id uuid;
begin
  insert into public.expense_payers (expense_id, member_id, paid_minor)
  select p_expense, (x ->> 'member_id')::uuid, (x ->> 'paid_minor')::bigint
  from jsonb_array_elements(coalesce(p -> 'payers', '[]')) x;

  insert into public.expense_participants (expense_id, member_id, share_minor, split_input)
  select p_expense, (x ->> 'member_id')::uuid, (x ->> 'share_minor')::bigint, (x ->> 'split_input')::numeric
  from jsonb_array_elements(coalesce(p -> 'participants', '[]')) x;

  for v_item in select * from jsonb_array_elements(coalesce(p -> 'items', '[]')) loop
    insert into public.expense_items (expense_id, name, amount_minor, position)
    values (p_expense, v_item ->> 'name', (v_item ->> 'amount_minor')::bigint, coalesce((v_item ->> 'position')::int, 0))
    returning id into v_item_id;
    insert into public.expense_item_assignees (item_id, member_id, weight)
    select v_item_id, (a ->> 'member_id')::uuid, coalesce((a ->> 'weight')::int, 1)
    from jsonb_array_elements(coalesce(v_item -> 'assignees', '[]')) a;
  end loop;

  insert into public.expense_charges (expense_id, kind, amount_minor, allocation)
  select p_expense, c ->> 'kind', (c ->> 'amount_minor')::bigint, c ->> 'allocation'
  from jsonb_array_elements(coalesce(p -> 'charges', '[]')) c;
end $$;

create or replace function private.delete_expense_lines(p_expense uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.expense_payers where expense_id = p_expense;
  delete from public.expense_participants where expense_id = p_expense;
  delete from public.expense_items where expense_id = p_expense; -- cascades to assignees
  delete from public.expense_charges where expense_id = p_expense;
$$;

-- Creator, any payer, or a space admin may edit or void.
create or replace function private.can_edit_expense(p_member public.space_members, p_expense public.expenses) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_member.role in ('owner', 'admin')
      or p_expense.created_by = p_member.user_id
      or exists (select 1 from public.expense_payers where expense_id = p_expense.id and member_id = p_member.id);
$$;

-- ---------------------------------------------------------------------------------------------
-- Spaces
-- ---------------------------------------------------------------------------------------------

-- p: { type, name, description?, base_currency?, placeholders?: [name], trip?: {destination, start_date, end_date, budget_minor} }
create or replace function public.rpc_create_space(p_actor uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_space uuid;
  v_type public.space_type := coalesce((p ->> 'type')::public.space_type, 'friends');
  v_name text;
begin
  if p_actor is null or not exists (select 1 from public.profiles where id = p_actor and deleted_at is null) then
    perform private.fail('PV403', 'not_authenticated');
  end if;
  if p ? 'trip' and v_type <> 'trip' then perform private.fail('PV400', 'trip_details_need_trip_space'); end if;

  insert into public.spaces (type, name, description, base_currency, created_by)
  values (v_type, p ->> 'name', p ->> 'description', coalesce(p ->> 'base_currency', 'INR'), p_actor)
  returning id into v_space;

  insert into public.space_members (space_id, user_id, display_name, role)
  select v_space, id, display_name, 'owner' from public.profiles where id = p_actor;

  for v_name in select jsonb_array_elements_text(coalesce(p -> 'placeholders', '[]')) loop
    insert into public.space_members (space_id, user_id, display_name) values (v_space, null, v_name);
  end loop;

  if v_type = 'trip' then
    insert into public.trip_details (space_id, destination, start_date, end_date, budget_minor, description)
    values (v_space, p -> 'trip' ->> 'destination', (p -> 'trip' ->> 'start_date')::date,
            (p -> 'trip' ->> 'end_date')::date, (p -> 'trip' ->> 'budget_minor')::bigint, p -> 'trip' ->> 'description');
  end if;

  perform private.audit(p_actor, v_space, 'space', v_space, 'create', null, p);
  return v_space;
end $$;

create or replace function public.rpc_add_placeholder(p_actor uuid, p_space uuid, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  m public.space_members := private.actor_member(p_actor, p_space);
  v_id uuid;
begin
  if m.role not in ('owner', 'admin') then perform private.fail('PV403', 'admin_only'); end if;
  insert into public.space_members (space_id, user_id, display_name) values (p_space, null, p_display_name)
  returning id into v_id;
  perform private.audit(p_actor, p_space, 'member', v_id, 'add_placeholder', null, jsonb_build_object('display_name', p_display_name));
  return v_id;
end $$;

-- Leaving is blocked while the member's balance is non-zero or settlements are pending.
create or replace function public.rpc_leave_space(p_actor uuid, p_space uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.space_members := private.actor_member(p_actor, p_space);
  v_balance bigint;
begin
  select balance_minor into v_balance from public.member_balances where member_id = m.id;
  if coalesce(v_balance, 0) <> 0 then
    perform private.fail('PV409', 'balance_not_zero', v_balance::text);
  end if;
  if exists (select 1 from public.settlements where status in ('pending', 'disputed') and m.id in (from_member, to_member)) then
    perform private.fail('PV409', 'open_settlements');
  end if;
  if m.role = 'owner' and not exists (
       select 1 from public.space_members where space_id = p_space and role = 'owner' and status = 'active' and id <> m.id) then
    perform private.fail('PV409', 'last_owner');
  end if;
  update public.space_members set status = 'left', left_at = now() where id = m.id;
  perform private.audit(p_actor, p_space, 'member', m.id, 'leave');
end $$;

-- ---------------------------------------------------------------------------------------------
-- Expenses
-- ---------------------------------------------------------------------------------------------

-- p: { client_request_id, title, description?, category?, amount_minor, currency?, split_method,
--      occurred_at, payment_method?, kind?, refund_of?,
--      payers: [{member_id, paid_minor}], participants: [{member_id, share_minor, split_input?}],
--      items?: [{name, amount_minor, position?, assignees: [{member_id, weight?}]}],
--      charges?: [{kind, amount_minor, allocation}] }
-- Idempotent: the same client_request_id returns the original expense id.
create or replace function public.rpc_create_expense(p_actor uuid, p_space uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  m public.space_members := private.actor_member(p_actor, p_space);
  v_id uuid;
  v_crid uuid := (p ->> 'client_request_id')::uuid;
begin
  if v_crid is null then perform private.fail('PV400', 'client_request_id_required'); end if;

  insert into public.expenses (space_id, kind, refund_of, title, description, category, amount_minor, currency,
                               split_method, occurred_at, payment_method, created_by, client_request_id)
  values (p_space, coalesce(p ->> 'kind', 'expense'), (p ->> 'refund_of')::uuid, p ->> 'title', p ->> 'description',
          coalesce(p ->> 'category', 'other'), (p ->> 'amount_minor')::bigint,
          coalesce(p ->> 'currency', (select base_currency from public.spaces where id = p_space)),
          p ->> 'split_method', coalesce((p ->> 'occurred_at')::timestamptz, now()), p ->> 'payment_method', p_actor, v_crid)
  on conflict (space_id, created_by, client_request_id) do nothing
  returning id into v_id;

  if v_id is null then -- a retry or double-tap: return the original
    select id into v_id from public.expenses where space_id = p_space and created_by = p_actor and client_request_id = v_crid;
    return v_id;
  end if;

  perform private.write_expense_lines(v_id, p);
  perform private.audit(p_actor, p_space, 'expense', v_id, 'create', null, private.expense_snapshot(v_id));
  perform private.notify(private.member_users(private.expense_member_ids(v_id)), p_actor, 'expense_created', p_space,
                         jsonb_build_object('expense_id', v_id, 'title', p ->> 'title'));
  return v_id;
end $$;

-- Replace an expense's contents. Optimistic locking: p_expected_revision must be current.
-- Returns the new revision number.
create or replace function public.rpc_update_expense(p_actor uuid, p_expense uuid, p_expected_revision int, p jsonb, p_reason text default null)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  e public.expenses;
  m public.space_members;
  v_before jsonb;
  v_before_members uuid[];
begin
  select * into e from public.expenses where id = p_expense for update;
  if not found then perform private.fail('PV404', 'expense_not_found'); end if;
  m := private.actor_member(p_actor, e.space_id);
  if not private.can_edit_expense(m, e) then perform private.fail('PV403', 'not_allowed'); end if;
  if e.status <> 'active' then perform private.fail('PV409', 'expense_voided'); end if;
  if e.revision <> p_expected_revision then
    perform private.fail('PV409', 'revision_conflict', e.revision::text);
  end if;

  v_before := private.expense_snapshot(p_expense);
  v_before_members := private.expense_member_ids(p_expense);
  insert into public.expense_revisions (expense_id, revision, snapshot, changed_by, reason)
  values (p_expense, e.revision, v_before, p_actor, p_reason);

  perform private.delete_expense_lines(p_expense);
  update public.expenses set
    title          = coalesce(p ->> 'title', title),
    description    = case when p ? 'description' then p ->> 'description' else description end,
    category       = coalesce(p ->> 'category', category),
    amount_minor   = coalesce((p ->> 'amount_minor')::bigint, amount_minor),
    split_method   = coalesce(p ->> 'split_method', split_method),
    occurred_at    = coalesce((p ->> 'occurred_at')::timestamptz, occurred_at),
    payment_method = case when p ? 'payment_method' then p ->> 'payment_method' else payment_method end,
    revision       = revision + 1,
    updated_at     = now()
  where id = p_expense;
  perform private.write_expense_lines(p_expense, p);

  perform private.audit(p_actor, e.space_id, 'expense', p_expense, 'update', v_before, private.expense_snapshot(p_expense));
  perform private.notify(private.member_users(v_before_members || private.expense_member_ids(p_expense)), p_actor,
                         'expense_updated', e.space_id, jsonb_build_object('expense_id', p_expense, 'title', e.title));
  return e.revision + 1;
end $$;

create or replace function public.rpc_void_expense(p_actor uuid, p_expense uuid, p_expected_revision int, p_reason text)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  e public.expenses;
  m public.space_members;
  v_before jsonb;
begin
  select * into e from public.expenses where id = p_expense for update;
  if not found then perform private.fail('PV404', 'expense_not_found'); end if;
  m := private.actor_member(p_actor, e.space_id);
  if not private.can_edit_expense(m, e) then perform private.fail('PV403', 'not_allowed'); end if;
  if e.status <> 'active' then perform private.fail('PV409', 'expense_voided'); end if;
  if e.revision <> p_expected_revision then perform private.fail('PV409', 'revision_conflict', e.revision::text); end if;
  if coalesce(trim(p_reason), '') = '' then perform private.fail('PV400', 'void_reason_required'); end if;
  if exists (select 1 from public.expenses where refund_of = p_expense and status = 'active') then
    perform private.fail('PV409', 'has_active_refunds');
  end if;

  v_before := private.expense_snapshot(p_expense);
  insert into public.expense_revisions (expense_id, revision, snapshot, changed_by, reason)
  values (p_expense, e.revision, v_before, p_actor, p_reason);
  update public.expenses
     set status = 'voided', void_reason = p_reason, voided_at = now(), voided_by = p_actor,
         revision = revision + 1, updated_at = now()
   where id = p_expense;

  perform private.audit(p_actor, e.space_id, 'expense', p_expense, 'void', v_before, private.expense_snapshot(p_expense));
  perform private.notify(private.member_users(private.expense_member_ids(p_expense)), p_actor, 'expense_voided',
                         e.space_id, jsonb_build_object('expense_id', p_expense, 'title', e.title, 'reason', p_reason));
  return e.revision + 1;
end $$;

-- Creator or admin may restore a voided expense, if everyone on it is still an active member.
create or replace function public.rpc_restore_expense(p_actor uuid, p_expense uuid, p_expected_revision int)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  e public.expenses;
  m public.space_members;
  v_before jsonb;
begin
  select * into e from public.expenses where id = p_expense for update;
  if not found then perform private.fail('PV404', 'expense_not_found'); end if;
  m := private.actor_member(p_actor, e.space_id);
  if not (m.role in ('owner', 'admin') or e.created_by = p_actor) then perform private.fail('PV403', 'not_allowed'); end if;
  if e.status <> 'voided' then perform private.fail('PV409', 'expense_not_voided'); end if;
  if e.revision <> p_expected_revision then perform private.fail('PV409', 'revision_conflict', e.revision::text); end if;
  if exists (select 1 from public.space_members where id = any (private.expense_member_ids(p_expense)) and status <> 'active') then
    perform private.fail('PV409', 'member_not_active');
  end if;

  v_before := private.expense_snapshot(p_expense);
  insert into public.expense_revisions (expense_id, revision, snapshot, changed_by, reason)
  values (p_expense, e.revision, v_before, p_actor, 'restore');
  update public.expenses
     set status = 'active', void_reason = null, voided_at = null, voided_by = null,
         revision = revision + 1, updated_at = now()
   where id = p_expense;

  perform private.audit(p_actor, e.space_id, 'expense', p_expense, 'restore', v_before, private.expense_snapshot(p_expense));
  return e.revision + 1;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Settlements. Lifecycle: pending -> confirmed | disputed | cancelled; disputed -> confirmed | cancelled.
-- Only confirmed settlements affect balances. Nothing is ever auto-confirmed.
-- ---------------------------------------------------------------------------------------------

-- Who may confirm or dispute: the counterparty (the side that did not record it). If the
-- counterparty is a placeholder with no account, any other active member with an account may
-- vouch for them, but never the initiator.
create or replace function private.can_respond_settlement(p_member public.space_members, s public.settlements) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_member.id = s.initiated_by then false
    when p_member.id = (case when s.initiated_by = s.from_member then s.to_member else s.from_member end) then true
    else p_member.user_id is not null and (
      select user_id is null from public.space_members
      where id = (case when s.initiated_by = s.from_member then s.to_member else s.from_member end))
  end;
$$;

-- p: { client_request_id, from_member, to_member, amount_minor, method?, note?, occurred_at? }
create or replace function public.rpc_record_settlement(p_actor uuid, p_space uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  m public.space_members := private.actor_member(p_actor, p_space);
  v_id uuid;
  v_from uuid := (p ->> 'from_member')::uuid;
  v_to uuid := (p ->> 'to_member')::uuid;
  v_crid uuid := (p ->> 'client_request_id')::uuid;
begin
  if v_crid is null then perform private.fail('PV400', 'client_request_id_required'); end if;
  if m.id not in (v_from, v_to) then perform private.fail('PV403', 'must_be_party'); end if;

  insert into public.settlements (space_id, from_member, to_member, amount_minor, currency, method, note,
                                  occurred_at, initiated_by, client_request_id)
  values (p_space, v_from, v_to, (p ->> 'amount_minor')::bigint, (select base_currency from public.spaces where id = p_space),
          p ->> 'method', p ->> 'note', coalesce((p ->> 'occurred_at')::timestamptz, now()), m.id, v_crid)
  on conflict (space_id, initiated_by, client_request_id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.settlements where space_id = p_space and initiated_by = m.id and client_request_id = v_crid;
    return v_id;
  end if;

  insert into public.settlement_events (settlement_id, actor_member, event, note) values (v_id, m.id, 'recorded', p ->> 'note');
  perform private.audit(p_actor, p_space, 'settlement', v_id, 'record', null,
                        (select to_jsonb(s) from public.settlements s where s.id = v_id));
  perform private.notify(private.member_users(array[v_from, v_to]), p_actor, 'settlement_recorded', p_space,
                         jsonb_build_object('settlement_id', v_id, 'amount_minor', p ->> 'amount_minor'));
  return v_id;
end $$;

-- p_response: 'confirm' | 'dispute'
create or replace function public.rpc_respond_settlement(p_actor uuid, p_settlement uuid, p_response text, p_note text default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.settlements;
  m public.space_members;
  v_status text;
begin
  select * into s from public.settlements where id = p_settlement for update;
  if not found then perform private.fail('PV404', 'settlement_not_found'); end if;
  m := private.actor_member(p_actor, s.space_id);
  if s.status <> 'pending' then perform private.fail('PV409', 'settlement_not_pending', s.status); end if;
  if not private.can_respond_settlement(m, s) then perform private.fail('PV403', 'not_counterparty'); end if;

  if p_response = 'confirm' then
    v_status := 'confirmed';
    update public.settlements set status = 'confirmed', confirmed_at = now() where id = s.id;
  elsif p_response = 'dispute' then
    v_status := 'disputed';
    update public.settlements set status = 'disputed' where id = s.id;
  else
    perform private.fail('PV400', 'invalid_response');
  end if;

  insert into public.settlement_events (settlement_id, actor_member, event, note) values (s.id, m.id, v_status, p_note);
  perform private.audit(p_actor, s.space_id, 'settlement', s.id, p_response, to_jsonb(s),
                        (select to_jsonb(x) from public.settlements x where x.id = s.id));
  perform private.notify(private.member_users(array[s.initiated_by]), p_actor, 'settlement_' || v_status, s.space_id,
                         jsonb_build_object('settlement_id', s.id));
  return v_status;
end $$;

create or replace function public.rpc_cancel_settlement(p_actor uuid, p_settlement uuid, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.settlements;
  m public.space_members;
begin
  select * into s from public.settlements where id = p_settlement for update;
  if not found then perform private.fail('PV404', 'settlement_not_found'); end if;
  m := private.actor_member(p_actor, s.space_id);
  if m.id <> s.initiated_by then perform private.fail('PV403', 'initiator_only'); end if;
  if s.status not in ('pending', 'disputed') then perform private.fail('PV409', 'settlement_not_open', s.status); end if;

  update public.settlements set status = 'cancelled' where id = s.id;
  insert into public.settlement_events (settlement_id, actor_member, event, note) values (s.id, m.id, 'cancelled', p_note);
  perform private.audit(p_actor, s.space_id, 'settlement', s.id, 'cancel', to_jsonb(s), null);
  perform private.notify(private.member_users(array[s.from_member, s.to_member]), p_actor, 'settlement_cancelled',
                         s.space_id, jsonb_build_object('settlement_id', s.id));
end $$;

-- An admin resolves a dispute. An admin who recorded the settlement cannot confirm it themselves.
create or replace function public.rpc_resolve_settlement(p_actor uuid, p_settlement uuid, p_outcome text, p_note text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.settlements;
  m public.space_members;
begin
  select * into s from public.settlements where id = p_settlement for update;
  if not found then perform private.fail('PV404', 'settlement_not_found'); end if;
  m := private.actor_member(p_actor, s.space_id);
  if m.role not in ('owner', 'admin') then perform private.fail('PV403', 'admin_only'); end if;
  if s.status <> 'disputed' then perform private.fail('PV409', 'settlement_not_disputed', s.status); end if;
  if coalesce(trim(p_note), '') = '' then perform private.fail('PV400', 'resolution_note_required'); end if;
  if p_outcome = 'confirmed' and m.id = s.initiated_by then perform private.fail('PV403', 'cannot_resolve_own'); end if;
  if p_outcome not in ('confirmed', 'cancelled') then perform private.fail('PV400', 'invalid_outcome'); end if;

  update public.settlements
     set status = p_outcome, confirmed_at = case when p_outcome = 'confirmed' then now() end
   where id = s.id;
  insert into public.settlement_events (settlement_id, actor_member, event, note)
  values (s.id, m.id, 'resolved_' || p_outcome, p_note);
  perform private.audit(p_actor, s.space_id, 'settlement', s.id, 'resolve_' || p_outcome, to_jsonb(s),
                        (select to_jsonb(x) from public.settlements x where x.id = s.id));
  perform private.notify(private.member_users(array[s.from_member, s.to_member]), p_actor, 'settlement_resolved',
                         s.space_id, jsonb_build_object('settlement_id', s.id, 'outcome', p_outcome));
end $$;

-- ---------------------------------------------------------------------------------------------
-- Privileges: only service_role may call the write functions.
-- ---------------------------------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.rpc_create_space(uuid, jsonb), public.rpc_add_placeholder(uuid, uuid, text), public.rpc_leave_space(uuid, uuid),
  public.rpc_create_expense(uuid, uuid, jsonb), public.rpc_update_expense(uuid, uuid, int, jsonb, text),
  public.rpc_void_expense(uuid, uuid, int, text), public.rpc_restore_expense(uuid, uuid, int),
  public.rpc_record_settlement(uuid, uuid, jsonb), public.rpc_respond_settlement(uuid, uuid, text, text),
  public.rpc_cancel_settlement(uuid, uuid, text), public.rpc_resolve_settlement(uuid, uuid, text, text)
  to service_role;

-- Triggers that run as the calling user may need to raise typed errors.
grant execute on function private.fail(text, text, text) to authenticated;
