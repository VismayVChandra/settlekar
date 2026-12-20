-- LOCAL BACKEND ONLY (never deployed): password storage for accounts that live in this
-- browser's database. Supabase Auth replaces this when a real project is connected.
-- Passwords are hashed in the browser with PBKDF2-SHA256 before they reach this table.

create schema if not exists local_auth;
revoke all on schema local_auth from public;

create table if not exists local_auth.accounts (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  email         text not null unique,
  salt          text not null,
  password_hash text not null,
  iterations    int not null,
  created_at    timestamptz not null default now()
);

create schema if not exists local_meta;
create table if not exists local_meta.migrations (
  name       text primary key,
  applied_at timestamptz not null default now()
);
