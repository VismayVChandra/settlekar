-- Foundation: private schema for helpers, deny-by-default privileges, shared trigger functions.
--
-- Supabase grants ALL on new public tables and EXECUTE on new functions to anon/authenticated by
-- default. This project is deny-by-default: every grant is made explicitly in the RLS migration.

create schema if not exists private;
revoke all on schema private from public;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public;

create or replace function private.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Raise a typed error. Codes: PV400 invalid input, PV403 forbidden, PV404 not found, PV409 conflict.
-- `message` is a stable machine-readable code the Edge Functions map to user-facing text.
create or replace function private.fail(p_code text, p_message text, p_detail text default null) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = p_code, message = p_message, detail = coalesce(p_detail, '');
end $$;
