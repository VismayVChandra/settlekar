-- Row Level Security. Deny by default: RLS on every table, explicit grants, explicit policies.
-- Reads go through RLS; money-affecting writes go only through the rpc_* functions.

-- ---------------------------------------------------------------------------------------------
-- Policy helpers: security definer (bypass RLS to avoid recursive policies), stable, empty
-- search_path, and `(select auth.uid())` so Postgres evaluates the uid once per statement.
-- ---------------------------------------------------------------------------------------------

create or replace function private.is_active_member(p_space uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.space_members m
                 where m.space_id = p_space and m.user_id = (select auth.uid()) and m.status = 'active');
$$;

-- Active members and members who left keep read access; removed members do not.
create or replace function private.can_read_space(p_space uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.space_members m
                 where m.space_id = p_space and m.user_id = (select auth.uid()) and m.status in ('active', 'left'));
$$;

create or replace function private.is_space_admin(p_space uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.space_members m
                 where m.space_id = p_space and m.user_id = (select auth.uid()) and m.status = 'active'
                   and m.role in ('owner', 'admin'));
$$;

create or replace function private.can_read_expense(p_expense uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select private.can_read_space(e.space_id) from public.expenses e where e.id = p_expense), false);
$$;

create or replace function private.can_read_settlement(p_settlement uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select private.can_read_space(s.space_id) from public.settlements s where s.id = p_settlement), false);
$$;

create or replace function private.can_read_item(p_item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select private.can_read_expense(i.expense_id) from public.expense_items i where i.id = p_item), false);
$$;

-- Profiles are visible to people you share (or shared) a space with.
create or replace function private.shares_space_with(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.space_members me
    join public.space_members them on them.space_id = me.space_id
    where me.user_id = (select auth.uid()) and me.status in ('active', 'left') and them.user_id = p_user);
$$;

-- `p_member` is the caller's own active membership in the space that owns `p_expense`.
create or replace function private.is_own_member_for_expense(p_member uuid, p_expense uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.space_members m join public.expenses e on e.space_id = m.space_id
    where m.id = p_member and e.id = p_expense and m.user_id = (select auth.uid()) and m.status = 'active');
$$;

create or replace function private.is_own_member(p_member uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.space_members m where m.id = p_member and m.user_id = (select auth.uid()));
$$;

grant usage on schema private to authenticated;
grant execute on function
  private.is_active_member(uuid), private.can_read_space(uuid), private.is_space_admin(uuid),
  private.can_read_expense(uuid), private.can_read_settlement(uuid), private.can_read_item(uuid),
  private.shares_space_with(uuid), private.is_own_member_for_expense(uuid, uuid), private.is_own_member(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Grants: start from nothing, then add exactly what each role needs.
-- ---------------------------------------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

-- service_role (Edge Functions) bypasses RLS, so take direct DML on money tables away from it
-- too: the only way to change them is through the rpc_* functions, which validate and audit.
revoke insert, update, delete, truncate on
  public.expenses, public.expense_payers, public.expense_participants, public.expense_items,
  public.expense_item_assignees, public.expense_charges, public.expense_revisions,
  public.settlements, public.settlement_events, public.space_members, public.audit_logs
  from service_role;

-- Read-only for signed-in users (RLS decides which rows).
grant select on
  public.profiles, public.spaces, public.trip_details, public.space_members, public.space_invitations,
  public.expenses, public.expense_payers, public.expense_participants, public.expense_items,
  public.expense_item_assignees, public.expense_charges, public.expense_revisions,
  public.expense_comments, public.expense_reactions, public.expense_flags,
  public.settlements, public.settlement_events, public.member_balances,
  public.notifications, public.audit_logs, public.personal_categories
  to authenticated;

-- Narrow writes.
grant update (display_name, avatar_url, upi_vpa, default_currency, notification_prefs) on public.profiles to authenticated;
grant insert (expense_id, member_id, body), update (body), delete on public.expense_comments to authenticated;
grant insert (expense_id, member_id, emoji), delete on public.expense_reactions to authenticated;
grant insert (expense_id, raised_by, reason) on public.expense_flags to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Personal tables: full CRUD on own rows.
grant select, insert, update, delete on
  public.personal_transactions, public.savings_goals, public.goal_contributions,
  public.wishlist_items, public.spending_decisions, public.personal_challenges
  to authenticated;
grant insert (name, icon, kind, user_id), update (name, icon), delete on public.personal_categories to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Enable RLS everywhere and add policies.
-- ---------------------------------------------------------------------------------------------

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    -- ENABLE, not FORCE: the security-definer rpc_* and helper functions run as the table owner.
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.shares_space_with(id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy spaces_select on public.spaces for select to authenticated using (private.can_read_space(id));
create policy trip_details_select on public.trip_details for select to authenticated using (private.can_read_space(space_id));
create policy space_members_select on public.space_members for select to authenticated using (private.can_read_space(space_id));
create policy space_invitations_select on public.space_invitations for select to authenticated using (private.is_space_admin(space_id));

create policy expenses_select on public.expenses for select to authenticated using (private.can_read_space(space_id));
create policy expense_payers_select on public.expense_payers for select to authenticated using (private.can_read_expense(expense_id));
create policy expense_participants_select on public.expense_participants for select to authenticated using (private.can_read_expense(expense_id));
create policy expense_items_select on public.expense_items for select to authenticated using (private.can_read_expense(expense_id));
create policy expense_item_assignees_select on public.expense_item_assignees for select to authenticated using (private.can_read_item(item_id));
create policy expense_charges_select on public.expense_charges for select to authenticated using (private.can_read_expense(expense_id));
create policy expense_revisions_select on public.expense_revisions for select to authenticated using (private.can_read_expense(expense_id));

create policy expense_comments_select on public.expense_comments for select to authenticated using (private.can_read_expense(expense_id));
create policy expense_comments_insert on public.expense_comments for insert to authenticated
  with check (private.is_own_member_for_expense(member_id, expense_id));
create policy expense_comments_update on public.expense_comments for update to authenticated
  using (private.is_own_member_for_expense(member_id, expense_id))
  with check (private.is_own_member_for_expense(member_id, expense_id));
create policy expense_comments_delete on public.expense_comments for delete to authenticated
  using (private.is_own_member(member_id));

create policy expense_reactions_select on public.expense_reactions for select to authenticated using (private.can_read_expense(expense_id));
create policy expense_reactions_insert on public.expense_reactions for insert to authenticated
  with check (private.is_own_member_for_expense(member_id, expense_id));
create policy expense_reactions_delete on public.expense_reactions for delete to authenticated
  using (private.is_own_member(member_id));

create policy expense_flags_select on public.expense_flags for select to authenticated using (private.can_read_expense(expense_id));
create policy expense_flags_insert on public.expense_flags for insert to authenticated
  with check (private.is_own_member_for_expense(raised_by, expense_id));

create policy settlements_select on public.settlements for select to authenticated using (private.can_read_space(space_id));
create policy settlement_events_select on public.settlement_events for select to authenticated using (private.can_read_settlement(settlement_id));

create policy notifications_select on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Admins see their space's audit trail; personal rows (space_id null) are never exposed.
create policy audit_logs_select on public.audit_logs for select to authenticated
  using (space_id is not null and private.is_space_admin(space_id));

create policy personal_categories_select on public.personal_categories for select to authenticated
  using (user_id is null or user_id = (select auth.uid()));
create policy personal_categories_write on public.personal_categories for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array['personal_transactions', 'savings_goals', 'goal_contributions',
                           'wishlist_items', 'spending_decisions', 'personal_challenges'] loop
    execute format(
      'create policy %1$s_owner on public.%1$I for all to authenticated
         using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;
