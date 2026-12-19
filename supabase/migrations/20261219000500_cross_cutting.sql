-- Notifications and the append-only audit log.

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  type       text not null,
  payload    jsonb not null default '{}',
  space_id   uuid references public.spaces (id) on delete cascade,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_unread_idx on public.notifications (user_id, created_at desc) where read_at is null;

create table public.audit_logs (
  id          bigint generated always as identity primary key,
  actor_id    uuid, -- profile id; deliberately no FK so the log survives anything
  space_id    uuid,
  entity_type text not null,
  entity_id   uuid,
  action      text not null,
  before      jsonb,
  after       jsonb,
  at          timestamptz not null default now()
);
create index audit_logs_space_idx on public.audit_logs (space_id, at desc);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id);

-- Append-only for everyone, including service_role and table owners (grants alone would not
-- stop the owner).
create or replace function private.trg_audit_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform private.fail('PV403', 'audit_log_is_append_only');
  return null;
end $$;
create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function private.trg_audit_immutable();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function private.trg_audit_immutable();

create or replace function private.audit(
  p_actor uuid, p_space uuid, p_entity_type text, p_entity_id uuid, p_action text,
  p_before jsonb default null, p_after jsonb default null
) returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs (actor_id, space_id, entity_type, entity_id, action, before, after)
  values (p_actor, p_space, p_entity_type, p_entity_id, p_action, p_before, p_after);
$$;

-- Notify a set of users, skipping nulls (placeholders) and the actor.
create or replace function private.notify(
  p_users uuid[], p_actor uuid, p_type text, p_space uuid, p_payload jsonb
) returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, type, space_id, payload)
  select distinct u, p_type, p_space, p_payload
  from unnest(p_users) as u
  where u is not null and u is distinct from p_actor;
$$;
