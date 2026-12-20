-- Read API: one function per screen, returning JSON.
--
-- SECURITY INVOKER: each runs as the calling user, so every row still passes through RLS. They
-- add shape, not access. Supabase calls them with supabase.rpc(); the local backend calls the
-- same SQL. Money is returned as text so it never passes through a lossy JS number.

create or replace function public.api_my_spaces() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(row order by row ->> 'last_activity_at' desc nulls last, row ->> 'name'), '[]')
  from (
    select jsonb_build_object(
      'id', s.id, 'type', s.type, 'name', s.name, 'status', s.status, 'currency', s.base_currency,
      'my_member_id', me.id, 'my_status', me.status, 'my_role', me.role,
      'my_balance_minor', coalesce((select b.balance_minor from public.member_balances b where b.member_id = me.id), 0)::text,
      'member_count', (select count(*) from public.space_members x where x.space_id = s.id and x.status = 'active'),
      'last_activity_at', greatest(s.created_at, (select max(e.created_at) from public.expenses e where e.space_id = s.id),
                                   (select max(t.created_at) from public.settlements t where t.space_id = s.id))
    ) as row
    from public.spaces s
    join public.space_members me on me.space_id = s.id and me.user_id = (select auth.uid()) and me.status in ('active', 'left')
  ) t;
$$;

create or replace function public.api_space(p_space uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'space', jsonb_build_object('id', s.id, 'type', s.type, 'name', s.name, 'description', s.description,
                                'status', s.status, 'currency', s.base_currency, 'created_at', s.created_at),
    'trip', (select to_jsonb(td) - 'space_id' || jsonb_build_object('budget_minor', td.budget_minor::text)
             from public.trip_details td where td.space_id = s.id),
    'me', (select jsonb_build_object('member_id', m.id, 'role', m.role, 'status', m.status)
           from public.space_members m where m.space_id = s.id and m.user_id = (select auth.uid())),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', m.id, 'display_name', m.display_name, 'user_id', m.user_id, 'role', m.role, 'status', m.status,
               'is_placeholder', m.user_id is null, 'joined_at', m.joined_at,
               'upi_vpa', (select p.upi_vpa from public.profiles p where p.id = m.user_id),
               'balance_minor', coalesce(b.balance_minor, 0)::text)
             order by (m.status = 'active') desc, m.joined_at, m.display_name)
      from public.space_members m left join public.member_balances b on b.member_id = m.id
      where m.space_id = s.id), '[]')
  )
  from public.spaces s where s.id = p_space;
$$;

create or replace function private.expense_card(e public.expenses) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'kind', 'expense', 'id', e.id, 'expense_kind', e.kind, 'refund_of', e.refund_of, 'title', e.title,
    'category', e.category, 'amount_minor', e.amount_minor::text, 'currency', e.currency, 'split_method', e.split_method,
    'occurred_at', e.occurred_at, 'created_at', e.created_at, 'status', e.status, 'void_reason', e.void_reason,
    'revision', e.revision, 'created_by', e.created_by, 'payment_method', e.payment_method, 'description', e.description,
    'payers', coalesce((select jsonb_agg(jsonb_build_object('member_id', p.member_id, 'amount_minor', p.paid_minor::text) order by p.paid_minor desc)
                        from public.expense_payers p where p.expense_id = e.id), '[]'),
    'participants', coalesce((select jsonb_agg(jsonb_build_object('member_id', x.member_id, 'amount_minor', x.share_minor::text,
                                                                  'split_input', x.split_input::text) order by x.share_minor desc)
                              from public.expense_participants x where x.expense_id = e.id), '[]'),
    'comment_count', (select count(*) from public.expense_comments c where c.expense_id = e.id),
    'open_flag_count', (select count(*) from public.expense_flags f where f.expense_id = e.id and f.status = 'open')
  );
$$;

-- Feed: expenses and settlements, newest first. Keyset pagination on occurred_at.
create or replace function public.api_space_feed(p_space uuid, p_before timestamptz default null, p_limit int default 40)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(item order by (item ->> 'occurred_at')::timestamptz desc, item ->> 'id'), '[]')
  from (
    select item from (
      select private.expense_card(e) as item, e.occurred_at
      from public.expenses e
      where e.space_id = p_space and (p_before is null or e.occurred_at < p_before)
      union all
      select jsonb_build_object(
               'kind', 'settlement', 'id', s.id, 'from_member', s.from_member, 'to_member', s.to_member,
               'amount_minor', s.amount_minor::text, 'currency', s.currency, 'status', s.status, 'method', s.method,
               'note', s.note, 'occurred_at', s.occurred_at, 'initiated_by', s.initiated_by, 'confirmed_at', s.confirmed_at),
             s.occurred_at
      from public.settlements s
      where s.space_id = p_space and (p_before is null or s.occurred_at < p_before)
    ) u
    order by occurred_at desc
    limit least(greatest(coalesce(p_limit, 40), 1), 100)
  ) page;
$$;

create or replace function public.api_expense(p_expense uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.expense_card(e) || jsonb_build_object(
    'space_id', e.space_id,
    'client_request_id', e.client_request_id, -- seeds rounding when the expense is edited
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

create or replace function public.api_space_settlements(p_space uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'from_member', s.from_member, 'to_member', s.to_member, 'amount_minor', s.amount_minor::text,
           'currency', s.currency, 'status', s.status, 'method', s.method, 'note', s.note, 'occurred_at', s.occurred_at,
           'initiated_by', s.initiated_by, 'confirmed_at', s.confirmed_at,
           'events', coalesce((select jsonb_agg(jsonb_build_object('event', ev.event, 'actor_member', ev.actor_member, 'note', ev.note, 'at', ev.at)
                                                order by ev.at)
                               from public.settlement_events ev where ev.settlement_id = s.id), '[]'))
         order by (s.status in ('pending', 'disputed')) desc, s.occurred_at desc), '[]')
  from public.settlements s where s.space_id = p_space;
$$;

-- Admins only (RLS on space_invitations). Never returns secrets: only hashes are stored.
create or replace function public.api_invitations(p_space uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'claim_member_id', i.claim_member_id, 'expires_at', i.expires_at,
                                               'max_uses', i.max_uses, 'use_count', i.use_count, 'created_at', i.created_at)
                            order by i.created_at desc), '[]')
  from public.space_invitations i
  where i.space_id = p_space and i.revoked_at is null and i.expires_at > now()
    and (i.max_uses is null or i.use_count < i.max_uses);
$$;

create or replace function public.api_my_notifications(p_limit int default 50) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'type', n.type, 'payload', n.payload, 'space_id', n.space_id,
                                               'space_name', (select s.name from public.spaces s where s.id = n.space_id),
                                               'read_at', n.read_at, 'created_at', n.created_at)
                            order by n.created_at desc), '[]')
  from (select * from public.notifications where user_id = (select auth.uid())
        order by created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) n;
$$;

create or replace function public.api_me() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'upi_vpa', p.upi_vpa,
                            'default_currency', p.default_currency,
                            'unread_notifications', (select count(*) from public.notifications n where n.user_id = p.id and n.read_at is null))
  from public.profiles p where p.id = (select auth.uid());
$$;

-- New functions are EXECUTE-able by PUBLIC by default (a global default that per-schema
-- "alter default privileges" cannot remove), so revoke explicitly, then grant to signed-in users.
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on function private.expense_card(public.expenses) from public;
-- Stop it happening again: future functions created by this role start with no PUBLIC EXECUTE.
alter default privileges revoke execute on functions from public;

-- private.expense_card is called from invoker functions, so signed-in users need EXECUTE on it.
grant execute on function private.expense_card(public.expenses) to authenticated;
grant execute on function
  public.api_my_spaces(), public.api_space(uuid), public.api_space_feed(uuid, timestamptz, int), public.api_expense(uuid),
  public.api_space_settlements(uuid), public.api_invitations(uuid), public.api_my_notifications(int), public.api_me()
  to authenticated;
-- The earlier blanket revoke also touched the write functions; restore service_role's access.
grant execute on all functions in schema public to service_role;
revoke execute on function
  public.api_my_spaces(), public.api_space(uuid), public.api_space_feed(uuid, timestamptz, int), public.api_expense(uuid),
  public.api_space_settlements(uuid), public.api_invitations(uuid), public.api_my_notifications(int), public.api_me()
  from service_role; -- reads are per-user; the server has no business calling them as itself
