-- Identity and Shared Spaces.

create table public.profiles (
  id                 uuid primary key references auth.users (id) on delete cascade,
  display_name       text not null check (char_length(display_name) between 1 and 60),
  avatar_url         text,
  upi_vpa            text check (upi_vpa ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z]{2,64}$'), -- e.g. name@okaxis
  default_currency   char(3) not null default 'INR' check (default_currency ~ '^[A-Z]{3}$'),
  notification_prefs jsonb not null default '{}',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz -- anonymised, never hard-deleted while ledger rows reference it
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();

-- Create a profile for every new auth user.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), 'New user'), 60)
  );
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

create type public.space_type as enum ('friends', 'trip', 'outing', 'hostel', 'project', 'custom');

create table public.spaces (
  id            uuid primary key default gen_random_uuid(),
  type          public.space_type not null default 'friends',
  name          text not null check (char_length(name) between 1 and 80),
  description   text check (char_length(description) <= 500),
  cover_path    text,
  base_currency char(3) not null default 'INR' check (base_currency ~ '^[A-Z]{3}$'),
  status        text not null default 'active' check (status in ('active', 'archived')),
  archived_at   timestamptz,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check ((status = 'archived') = (archived_at is not null))
);
create trigger spaces_updated_at before update on public.spaces
  for each row execute function private.set_updated_at();

-- base_currency is fixed at creation: mixing currencies inside one balance is a bug source.
create or replace function private.spaces_lock_currency() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.base_currency is distinct from old.base_currency then
    perform private.fail('PV400', 'currency_immutable');
  end if;
  return new;
end $$;
create trigger spaces_lock_currency before update on public.spaces
  for each row execute function private.spaces_lock_currency();

create table public.trip_details (
  space_id     uuid primary key references public.spaces (id) on delete cascade,
  destination  text,
  start_date   date,
  end_date     date,
  budget_minor bigint check (budget_minor >= 0),
  description  text,
  check (end_date >= start_date)
);

-- Financial rows reference member ids, never user ids: that is what makes placeholders,
-- leaving, and account anonymisation work without rewriting history.
create table public.space_members (
  id           uuid primary key default gen_random_uuid(),
  space_id     uuid not null references public.spaces (id) on delete restrict,
  user_id      uuid references public.profiles (id) on delete set null, -- null = placeholder
  display_name text not null check (char_length(display_name) between 1 and 60),
  role         text not null default 'member' check (role in ('owner', 'admin', 'member')),
  status       text not null default 'active' check (status in ('active', 'left', 'removed')),
  joined_at    timestamptz not null default now(),
  left_at      timestamptz,
  created_at   timestamptz not null default now(),
  unique (space_id, user_id), -- NULLs (placeholders) may repeat
  unique (id, space_id),      -- target for composite same-space foreign keys
  check ((status = 'active') = (left_at is null))
);

create table public.space_invitations (
  id              uuid primary key default gen_random_uuid(),
  space_id        uuid not null references public.spaces (id) on delete cascade,
  code_hash       text not null unique, -- only hashes are stored
  token_hash      text not null unique,
  claim_member_id uuid,                 -- set: this invite claims one specific placeholder
  created_by      uuid references public.profiles (id) on delete set null,
  expires_at      timestamptz not null,
  max_uses        int check (max_uses > 0),
  use_count       int not null default 0 check (use_count >= 0),
  revoked_at      timestamptz,
  created_at      timestamptz not null default now(),
  foreign key (claim_member_id, space_id) references public.space_members (id, space_id),
  check (max_uses is null or use_count <= max_uses),
  check (claim_member_id is null or max_uses = 1)
);

create index space_members_user_active_idx on public.space_members (user_id) where status = 'active';
create index space_members_space_idx on public.space_members (space_id);
