-- Invitations, joining, placeholder claims, member removal, space edits.
--
-- Secrets: an 8-character join code (no 0/O/1/I/L) and a 128+-bit link token. Only SHA-256
-- hashes are stored; the plaintext is returned once, to the admin who creates the invite.
-- Randomness comes from gen_random_uuid() (pg_strong_random), so no extension is needed.

create or replace function private.sha256_hex(p text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p, 'UTF8')), 'hex');
$$;

create or replace function private.normalize_code(p text) returns text
language sql immutable set search_path = '' as $$
  select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'));
$$;

-- Random string over an unambiguous 31-character alphabet, without modulo bias.
create or replace function private.random_code(p_len int) returns text
language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  pool bytea := ''::bytea;
  b int;
  i int := 0;
  out text := '';
  u text;
begin
  while length(out) < p_len loop
    if i >= length(pool) then
      -- 14 fully random bytes per uuid: bytes 0-5, 7 and 9-15. Byte 6 (version) and byte 8
      -- (variant) have fixed bits, so they are skipped.
      u := replace(gen_random_uuid()::text, '-', '');
      pool := decode(substr(u, 1, 12) || substr(u, 15, 2) || substr(u, 19, 14), 'hex');
      i := 0;
    end if;
    b := get_byte(pool, i);
    i := i + 1;
    if b < 248 then -- 248 = 8 * 31: reject the remainder so every symbol is equally likely
      out := out || substr(alphabet, (b % 31) + 1, 1);
    end if;
  end loop;
  return out;
end $$;

create or replace function private.random_token() returns text
language sql volatile set search_path = '' as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); -- 244 random bits
$$;

-- p: { expires_in_days? (default 7, max 30), max_uses?, claim_member_id? }
-- Returns { id, code, token, expires_at }. The code and token are shown once and never stored.
create or replace function public.rpc_create_invitation(p_actor uuid, p_space uuid, p jsonb default '{}')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.space_members := private.actor_member(p_actor, p_space);
  v_days int := least(greatest(coalesce((p ->> 'expires_in_days')::int, 7), 1), 30);
  v_claim uuid := (p ->> 'claim_member_id')::uuid;
  v_max int := (p ->> 'max_uses')::int;
  v_code text;
  v_token text := private.random_token();
  v_id uuid;
  v_expires timestamptz := now() + make_interval(days => v_days);
begin
  if m.role not in ('owner', 'admin') then perform private.fail('PV403', 'admin_only'); end if;
  if v_claim is not null then
    if not exists (select 1 from public.space_members where id = v_claim and space_id = p_space
                   and user_id is null and status = 'active') then
      perform private.fail('PV400', 'not_a_placeholder');
    end if;
    v_max := 1; -- a claim invite is single-use and bound to one placeholder
  end if;

  loop -- codes are short, so retry on the (rare) collision
    v_code := private.random_code(8);
    exit when not exists (select 1 from public.space_invitations where code_hash = private.sha256_hex(v_code));
  end loop;

  insert into public.space_invitations (space_id, code_hash, token_hash, claim_member_id, created_by, expires_at, max_uses)
  values (p_space, private.sha256_hex(v_code), private.sha256_hex(v_token), v_claim, p_actor, v_expires, v_max)
  returning id into v_id;

  perform private.audit(p_actor, p_space, 'invitation', v_id, 'create', null,
                        jsonb_build_object('claim_member_id', v_claim, 'max_uses', v_max, 'expires_at', v_expires));
  return jsonb_build_object('id', v_id, 'code', v_code, 'token', v_token, 'expires_at', v_expires);
end $$;

create or replace function public.rpc_revoke_invitation(p_actor uuid, p_invitation uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  inv public.space_invitations;
  m public.space_members;
begin
  select * into inv from public.space_invitations where id = p_invitation for update;
  if not found then perform private.fail('PV404', 'invitation_not_found'); end if;
  m := private.actor_member(p_actor, inv.space_id);
  if m.role not in ('owner', 'admin') then perform private.fail('PV403', 'admin_only'); end if;
  update public.space_invitations set revoked_at = coalesce(revoked_at, now()) where id = inv.id;
  perform private.audit(p_actor, inv.space_id, 'invitation', inv.id, 'revoke');
end $$;

-- Join with a code ("ABCD-EFGH") or a link token. Every failure is the same 'invite_invalid',
-- so codes can't be probed. Idempotent for people who are already members.
create or replace function public.rpc_join_space(p_actor uuid, p_secret text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  inv public.space_invitations;
  existing public.space_members;
  v_name text;
  v_member uuid;
begin
  if p_actor is null or not exists (select 1 from public.profiles where id = p_actor and deleted_at is null) then
    perform private.fail('PV403', 'not_authenticated');
  end if;

  select * into inv from public.space_invitations
   where code_hash = private.sha256_hex(private.normalize_code(p_secret))
      or token_hash = private.sha256_hex(lower(trim(coalesce(p_secret, ''))))
   for update;
  if not found or inv.revoked_at is not null or inv.expires_at <= now()
     or (inv.max_uses is not null and inv.use_count >= inv.max_uses)
     or (select status from public.spaces where id = inv.space_id) <> 'active' then
    perform private.fail('PV404', 'invite_invalid');
  end if;

  select * into existing from public.space_members where space_id = inv.space_id and user_id = p_actor;
  if found then
    if existing.status = 'active' then return inv.space_id; end if; -- already in: nothing to do
    if existing.status = 'removed' then perform private.fail('PV404', 'invite_invalid'); end if;
    update public.space_members set status = 'active', left_at = null where id = existing.id; -- rejoin after leaving
    v_member := existing.id;
  else
    select display_name into v_name from public.profiles where id = p_actor;
    if inv.claim_member_id is not null then
      update public.space_members set user_id = p_actor, display_name = v_name
       where id = inv.claim_member_id and user_id is null and status = 'active'
       returning id into v_member;
      if v_member is null then perform private.fail('PV404', 'invite_invalid'); end if; -- already claimed
    else
      insert into public.space_members (space_id, user_id, display_name) values (inv.space_id, p_actor, v_name)
      returning id into v_member;
    end if;
  end if;

  update public.space_invitations set use_count = use_count + 1 where id = inv.id;
  perform private.audit(p_actor, inv.space_id, 'member', v_member,
                        case when inv.claim_member_id is not null then 'claim' else 'join' end);
  perform private.notify(
    (select coalesce(array_agg(user_id), '{}') from public.space_members
      where space_id = inv.space_id and status = 'active' and user_id is not null),
    p_actor, 'member_joined', inv.space_id, jsonb_build_object('member_id', v_member, 'name', v_name));
  return inv.space_id;
end $$;

-- Admins remove a member (or a placeholder) whose balance is zero. The owner can't be removed.
create or replace function public.rpc_remove_member(p_actor uuid, p_space uuid, p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.space_members := private.actor_member(p_actor, p_space);
  t public.space_members;
  v_balance bigint;
begin
  if m.role not in ('owner', 'admin') then perform private.fail('PV403', 'admin_only'); end if;
  select * into t from public.space_members where id = p_member and space_id = p_space for update;
  if not found or t.status <> 'active' then perform private.fail('PV404', 'member_not_found'); end if;
  if t.id = m.id then perform private.fail('PV400', 'use_leave_instead'); end if;
  if t.role = 'owner' then perform private.fail('PV403', 'cannot_remove_owner'); end if;
  select balance_minor into v_balance from public.member_balances where member_id = t.id;
  if coalesce(v_balance, 0) <> 0 then perform private.fail('PV409', 'balance_not_zero', v_balance::text); end if;
  if exists (select 1 from public.settlements where status in ('pending', 'disputed') and t.id in (from_member, to_member)) then
    perform private.fail('PV409', 'open_settlements');
  end if;
  update public.space_members set status = 'removed', left_at = now() where id = t.id;
  perform private.audit(p_actor, p_space, 'member', t.id, 'remove');
end $$;

-- p: { name?, description? }
create or replace function public.rpc_update_space(p_actor uuid, p_space uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.space_members := private.actor_member(p_actor, p_space);
  v_before jsonb;
begin
  if m.role not in ('owner', 'admin') then perform private.fail('PV403', 'admin_only'); end if;
  select to_jsonb(s) into v_before from public.spaces s where id = p_space;
  update public.spaces set
    name        = coalesce(p ->> 'name', name),
    description = case when p ? 'description' then p ->> 'description' else description end
  where id = p_space;
  perform private.audit(p_actor, p_space, 'space', p_space, 'update', v_before, (select to_jsonb(s) from public.spaces s where id = p_space));
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.rpc_create_invitation(uuid, uuid, jsonb), public.rpc_revoke_invitation(uuid, uuid),
  public.rpc_join_space(uuid, text), public.rpc_remove_member(uuid, uuid, uuid),
  public.rpc_update_space(uuid, uuid, jsonb)
  to service_role;
