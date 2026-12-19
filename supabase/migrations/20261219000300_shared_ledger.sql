-- Shared financial records: expenses and settlements. All money is bigint minor units (paise).

create table public.expenses (
  id                    uuid primary key default gen_random_uuid(),
  space_id              uuid not null references public.spaces (id) on delete restrict,
  kind                  text not null default 'expense' check (kind in ('expense', 'refund')),
  refund_of             uuid references public.expenses (id) on delete restrict,
  title                 text not null check (char_length(title) between 1 and 120),
  description           text check (char_length(description) <= 1000),
  category              text not null default 'other'
                          check (category in ('food', 'transport', 'shopping', 'entertainment', 'education', 'stay', 'other')),
  amount_minor          bigint not null check (amount_minor > 0),
  currency              char(3) not null,
  original_amount_minor bigint check (original_amount_minor > 0), -- reserved: multi-currency
  original_currency     char(3),
  fx_rate               numeric(18, 8) check (fx_rate > 0),
  split_method          text not null check (split_method in ('equal', 'exact', 'percent', 'shares', 'items')),
  occurred_at           timestamptz not null,
  payment_method        text check (payment_method in ('cash', 'upi', 'card', 'netbanking', 'other')),
  status                text not null default 'active' check (status in ('active', 'voided')),
  void_reason           text,
  voided_at             timestamptz,
  voided_by             uuid references public.profiles (id) on delete set null,
  revision              int not null default 1 check (revision >= 1),
  created_by            uuid references public.profiles (id) on delete set null,
  client_request_id     uuid not null,
  receipt_path          text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (space_id, created_by, client_request_id), -- double-tap / retry guard
  check ((kind = 'refund') = (refund_of is not null)),
  check (status = 'active' or (void_reason is not null and char_length(void_reason) > 0 and voided_at is not null)),
  check ((original_amount_minor is null) = (original_currency is null) and (original_currency is null) = (fx_rate is null))
);

create table public.expense_payers (
  expense_id uuid not null references public.expenses (id) on delete cascade,
  member_id  uuid not null references public.space_members (id) on delete restrict,
  paid_minor bigint not null check (paid_minor > 0),
  primary key (expense_id, member_id)
);

create table public.expense_participants (
  expense_id  uuid not null references public.expenses (id) on delete cascade,
  member_id   uuid not null references public.space_members (id) on delete restrict,
  share_minor bigint not null check (share_minor >= 0),
  split_input numeric, -- raw input: bps for percent, weight for shares, amount for exact
  primary key (expense_id, member_id)
);

create table public.expense_items (
  id           uuid primary key default gen_random_uuid(),
  expense_id   uuid not null references public.expenses (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 120),
  amount_minor bigint not null check (amount_minor > 0),
  position     int not null default 0
);

create table public.expense_item_assignees (
  item_id   uuid not null references public.expense_items (id) on delete cascade,
  member_id uuid not null references public.space_members (id) on delete restrict,
  weight    int not null default 1 check (weight > 0),
  primary key (item_id, member_id)
);

create table public.expense_charges (
  id           uuid primary key default gen_random_uuid(),
  expense_id   uuid not null references public.expenses (id) on delete cascade,
  kind         text not null check (kind in ('tax', 'tip', 'service', 'delivery', 'discount', 'other')),
  amount_minor bigint not null check (amount_minor <> 0), -- signed: discounts negative
  allocation   text not null check (allocation in ('equal', 'proportional', 'custom'))
);

create table public.expense_revisions (
  id         uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses (id) on delete cascade,
  revision   int not null,
  snapshot   jsonb not null,
  changed_by uuid references public.profiles (id) on delete set null,
  reason     text,
  changed_at timestamptz not null default now(),
  unique (expense_id, revision)
);

create table public.expense_comments (
  id         uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses (id) on delete cascade,
  member_id  uuid not null references public.space_members (id) on delete restrict,
  body       text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger expense_comments_updated_at before update on public.expense_comments
  for each row execute function private.set_updated_at();

create table public.expense_reactions (
  expense_id uuid not null references public.expenses (id) on delete cascade,
  member_id  uuid not null references public.space_members (id) on delete restrict,
  emoji      text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (expense_id, member_id, emoji)
);

create table public.expense_flags (
  id          uuid primary key default gen_random_uuid(),
  expense_id  uuid not null references public.expenses (id) on delete cascade,
  raised_by   uuid not null references public.space_members (id) on delete restrict,
  reason      text not null check (char_length(reason) between 1 and 500),
  status      text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by uuid references public.space_members (id) on delete restrict,
  resolved_at timestamptz,
  created_at  timestamptz not null default now(),
  check ((status = 'open') = (resolved_at is null))
);

create table public.settlements (
  id                uuid primary key default gen_random_uuid(),
  space_id          uuid not null references public.spaces (id) on delete restrict,
  from_member       uuid not null, -- the payer
  to_member         uuid not null, -- the receiver
  amount_minor      bigint not null check (amount_minor > 0),
  currency          char(3) not null,
  method            text check (method in ('cash', 'upi', 'card', 'netbanking', 'other')),
  note              text check (char_length(note) <= 500),
  occurred_at       timestamptz not null default now(),
  status            text not null default 'pending' check (status in ('pending', 'confirmed', 'disputed', 'cancelled')),
  initiated_by      uuid not null, -- member id of whoever recorded it
  confirmed_at      timestamptz,
  client_request_id uuid not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- composite keys make cross-space settlements impossible at the schema level
  foreign key (from_member, space_id) references public.space_members (id, space_id),
  foreign key (to_member, space_id) references public.space_members (id, space_id),
  foreign key (initiated_by, space_id) references public.space_members (id, space_id),
  unique (space_id, initiated_by, client_request_id),
  check (from_member <> to_member),
  check (initiated_by in (from_member, to_member)),
  check ((status = 'confirmed') = (confirmed_at is not null))
);
create trigger settlements_updated_at before update on public.settlements
  for each row execute function private.set_updated_at();

create table public.settlement_events (
  id            uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.settlements (id) on delete cascade,
  actor_member  uuid references public.space_members (id) on delete restrict,
  event         text not null check (event in ('recorded', 'confirmed', 'disputed', 'cancelled', 'resolved_confirmed', 'resolved_cancelled', 'reminded')),
  note          text check (char_length(note) <= 500),
  at            timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- Invariants, enforced by the database at commit time (not just application code).
-- ---------------------------------------------------------------------------------------------

-- Deferred: after every statement in the transaction, an expense must balance.
create or replace function private.assert_expense_consistent(p_expense uuid) returns void
language plpgsql set search_path = '' as $$
declare
  e        public.expenses;
  paid     bigint;
  shares   bigint;
  n_payers int;
  n_parts  int;
  space_currency char(3);
  refunded bigint;
  orig     public.expenses;
begin
  select * into e from public.expenses where id = p_expense;
  if not found then return; end if;

  select coalesce(sum(paid_minor), 0), count(*) into paid, n_payers from public.expense_payers where expense_id = p_expense;
  select coalesce(sum(share_minor), 0), count(*) into shares, n_parts from public.expense_participants where expense_id = p_expense;

  if n_payers = 0 or n_parts = 0 then
    perform private.fail('PV400', 'expense_needs_payer_and_participant', p_expense::text);
  end if;
  if paid <> e.amount_minor then
    perform private.fail('PV400', 'expense_payers_mismatch', format('%s paid vs %s total', paid, e.amount_minor));
  end if;
  if shares <> e.amount_minor then
    perform private.fail('PV400', 'expense_shares_mismatch', format('%s shares vs %s total', shares, e.amount_minor));
  end if;

  if exists (
    select 1 from public.expense_payers p join public.space_members m on m.id = p.member_id
    where p.expense_id = p_expense and m.space_id <> e.space_id
    union all
    select 1 from public.expense_participants x join public.space_members m on m.id = x.member_id
    where x.expense_id = p_expense and m.space_id <> e.space_id
  ) then
    perform private.fail('PV400', 'member_not_in_space');
  end if;

  select base_currency into space_currency from public.spaces where id = e.space_id;
  if e.currency <> space_currency then
    perform private.fail('PV400', 'currency_mismatch', format('%s vs space %s', e.currency, space_currency));
  end if;

  if e.kind = 'refund' then
    select * into orig from public.expenses where id = e.refund_of;
    if orig.space_id <> e.space_id or orig.kind <> 'expense' then
      perform private.fail('PV400', 'invalid_refund_target');
    end if;
    if e.status = 'active' and orig.status <> 'active' then
      perform private.fail('PV400', 'refund_of_voided_expense');
    end if;
    select coalesce(sum(amount_minor), 0) into refunded
      from public.expenses where refund_of = orig.id and kind = 'refund' and status = 'active';
    if refunded > orig.amount_minor then
      perform private.fail('PV400', 'refund_exceeds_remaining', format('%s refunded of %s', refunded, orig.amount_minor));
    end if;
  end if;
end $$;

create or replace function private.trg_expense_consistent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'expenses' then
    perform private.assert_expense_consistent(coalesce(new.id, old.id));
    -- an original's refund cap must also hold when a refund row changes
    if coalesce(new.refund_of, old.refund_of) is not null then
      perform private.assert_expense_consistent(coalesce(new.refund_of, old.refund_of));
    end if;
  else
    perform private.assert_expense_consistent(coalesce(new.expense_id, old.expense_id));
  end if;
  return null;
end $$;

create constraint trigger expenses_consistent after insert or update on public.expenses
  deferrable initially deferred for each row execute function private.trg_expense_consistent();
create constraint trigger expense_payers_consistent after insert or update or delete on public.expense_payers
  deferrable initially deferred for each row execute function private.trg_expense_consistent();
create constraint trigger expense_participants_consistent after insert or update or delete on public.expense_participants
  deferrable initially deferred for each row execute function private.trg_expense_consistent();

-- Immediate: only active members can be newly added to an expense or settlement. (Checked on
-- insert only, so voiding an old expense that involves someone who has since left still works.)
create or replace function private.trg_member_must_be_active() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_row    jsonb := to_jsonb(new); -- generic access: the three tables name their columns differently
  v_ids    uuid[];
  v_status text;
begin
  v_ids := case when tg_table_name = 'settlements'
                then array[(v_row ->> 'from_member')::uuid, (v_row ->> 'to_member')::uuid]
                else array[(v_row ->> 'member_id')::uuid] end;
  for v_status in select m.status from public.space_members m where m.id = any (v_ids)
  loop
    if v_status <> 'active' then perform private.fail('PV400', 'member_not_active'); end if;
  end loop;
  return new;
end $$;

create trigger expense_payers_active before insert on public.expense_payers
  for each row execute function private.trg_member_must_be_active();
create trigger expense_participants_active before insert on public.expense_participants
  for each row execute function private.trg_member_must_be_active();
create trigger settlements_active before insert on public.settlements
  for each row execute function private.trg_member_must_be_active();

create or replace function private.trg_settlement_currency() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.currency <> (select base_currency from public.spaces where id = new.space_id) then
    perform private.fail('PV400', 'currency_mismatch');
  end if;
  if tg_op = 'UPDATE' and (new.amount_minor, new.from_member, new.to_member, new.space_id, new.currency)
     is distinct from (old.amount_minor, old.from_member, old.to_member, old.space_id, old.currency)
     and old.status <> 'pending' then
    perform private.fail('PV409', 'settlement_locked'); -- only pending settlements may change terms
  end if;
  return new;
end $$;
create trigger settlements_currency before insert or update on public.settlements
  for each row execute function private.trg_settlement_currency();

-- Indexes
create index expenses_feed_idx on public.expenses (space_id, occurred_at desc) where status = 'active';
create index expenses_refund_of_idx on public.expenses (refund_of) where refund_of is not null;
create index expense_payers_member_idx on public.expense_payers (member_id);
create index expense_participants_member_idx on public.expense_participants (member_id);
create index expense_items_expense_idx on public.expense_items (expense_id);
create index expense_charges_expense_idx on public.expense_charges (expense_id);
create index expense_comments_expense_idx on public.expense_comments (expense_id, created_at);
create index expense_flags_expense_idx on public.expense_flags (expense_id) where status = 'open';
create index settlements_space_status_idx on public.settlements (space_id, status);
create index settlements_from_idx on public.settlements (from_member);
create index settlements_to_idx on public.settlements (to_member);
create index settlement_events_settlement_idx on public.settlement_events (settlement_id, at);
