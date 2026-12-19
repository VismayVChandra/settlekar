-- Personal finance and goals. Owner-only tables; nothing here is shared.

create table public.personal_categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.profiles (id) on delete cascade, -- null = built-in default
  name       text not null check (char_length(name) between 1 and 40),
  icon       text,
  kind       text not null check (kind in ('expense', 'income')),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  check (is_default = (user_id is null))
);
create unique index personal_categories_name_idx on public.personal_categories (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, lower(name));

-- Same fixed list as shared expenses so combined category charts need no mapping.
insert into public.personal_categories (name, icon, kind, is_default) values
  ('Food', 'utensils', 'expense', true), ('Transport', 'bus', 'expense', true),
  ('Shopping', 'shopping-bag', 'expense', true), ('Entertainment', 'clapperboard', 'expense', true),
  ('Education', 'book', 'expense', true), ('Stay', 'bed', 'expense', true), ('Other', 'circle', 'expense', true),
  ('Allowance', 'wallet', 'income', true), ('Salary', 'briefcase', 'income', true),
  ('Gift', 'gift', 'income', true), ('Other income', 'circle', 'income', true);

create table public.personal_transactions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete cascade,
  type              text not null check (type in ('income', 'expense', 'opening_balance', 'adjustment')),
  -- adjustments are signed ("adjust to actual"); everything else is a positive magnitude
  amount_minor      bigint not null check (amount_minor <> 0),
  currency          char(3) not null default 'INR',
  category_id       uuid references public.personal_categories (id) on delete set null,
  occurred_at       timestamptz not null default now(),
  note              text check (char_length(note) <= 500),
  intent_tag        text check (intent_tag in ('necessary', 'planned', 'unplanned', 'impulse')),
  client_request_id uuid,
  created_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  unique (user_id, client_request_id),
  check (type = 'adjustment' or amount_minor > 0)
);

create table public.savings_goals (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 80),
  target_minor bigint not null check (target_minor > 0),
  currency     char(3) not null default 'INR',
  deadline     date,
  cover_path   text,
  description  text,
  status       text not null default 'active' check (status in ('active', 'completed', 'archived')),
  completed_at timestamptz,
  created_at   timestamptz not null default now(),
  unique (id, user_id) -- saved amount is DERIVED from contributions, never stored
);

create table public.goal_contributions (
  id                uuid primary key default gen_random_uuid(),
  goal_id           uuid not null,
  user_id           uuid not null,
  amount_minor      bigint not null check (amount_minor <> 0), -- negative = withdrawal
  source            text not null default 'manual' check (source in ('manual', 'spend_with_purpose', 'challenge')),
  decision_id       uuid,
  occurred_at       timestamptz not null default now(),
  client_request_id uuid,
  created_at        timestamptz not null default now(),
  foreign key (goal_id, user_id) references public.savings_goals (id, user_id) on delete cascade,
  unique (user_id, client_request_id)
);

-- A goal can never hold less than zero.
create or replace function private.trg_goal_not_negative() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select coalesce(sum(amount_minor), 0) from public.goal_contributions where goal_id = coalesce(new.goal_id, old.goal_id)) < 0 then
    perform private.fail('PV400', 'withdrawal_exceeds_saved');
  end if;
  return null;
end $$;
create constraint trigger goal_contributions_not_negative after insert or update or delete on public.goal_contributions
  deferrable initially deferred for each row execute function private.trg_goal_not_negative();

create table public.wishlist_items (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references public.profiles (id) on delete cascade,
  name                text not null check (char_length(name) between 1 and 120),
  est_price_minor     bigint check (est_price_minor > 0),
  image_path          text,
  priority            int not null default 0,
  description         text,
  target_date         date,
  cooling_off_ends_at timestamptz,
  status              text not null default 'waiting' check (status in ('waiting', 'bought', 'dropped', 'moved_to_goal')),
  goal_id             uuid,
  created_at          timestamptz not null default now(),
  foreign key (goal_id, user_id) references public.savings_goals (id, user_id) on delete set null (goal_id)
);

create table public.spending_decisions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete cascade,
  amount_minor     bigint not null check (amount_minor > 0),
  description      text,
  outcome          text not null check (outcome in ('spent', 'redirected', 'partial', 'skipped')),
  redirected_minor bigint not null default 0 check (redirected_minor >= 0),
  goal_id          uuid,
  personal_txn_id  uuid references public.personal_transactions (id) on delete set null,
  created_at       timestamptz not null default now(),
  foreign key (goal_id, user_id) references public.savings_goals (id, user_id) on delete set null (goal_id),
  check (redirected_minor <= amount_minor),
  check ((outcome in ('redirected', 'partial')) = (redirected_minor > 0))
);

create table public.personal_challenges (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  template   text not null,
  params     jsonb not null default '{}',
  starts_on  date not null,
  ends_on    date not null,
  status     text not null default 'active' check (status in ('active', 'completed', 'failed', 'abandoned')),
  progress   jsonb not null default '{}',
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create index personal_transactions_user_idx on public.personal_transactions (user_id, occurred_at desc) where deleted_at is null;
create index goal_contributions_goal_idx on public.goal_contributions (goal_id);
create index savings_goals_user_idx on public.savings_goals (user_id);
create index wishlist_items_user_idx on public.wishlist_items (user_id);
create index spending_decisions_user_idx on public.spending_decisions (user_id, created_at desc);
