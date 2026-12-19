-- Balances are DERIVED, never stored. Positive = is owed, negative = owes.
-- security_invoker: the view runs with the caller's RLS, so it can't leak other spaces.

create view public.member_balances with (security_invoker = true) as
with deltas as (
  select e.space_id, p.member_id, e.currency,
         p.paid_minor * (case e.kind when 'refund' then -1 else 1 end) as d
  from public.expenses e join public.expense_payers p on p.expense_id = e.id
  where e.status = 'active'
  union all
  select e.space_id, x.member_id, e.currency,
         -x.share_minor * (case e.kind when 'refund' then -1 else 1 end)
  from public.expenses e join public.expense_participants x on x.expense_id = e.id
  where e.status = 'active'
  union all
  select space_id, from_member, currency, amount_minor from public.settlements where status = 'confirmed'
  union all
  select space_id, to_member, currency, -amount_minor from public.settlements where status = 'confirmed'
)
select m.space_id, m.id as member_id, s.base_currency as currency,
       coalesce(sum(d.d), 0)::bigint as balance_minor
from public.space_members m
join public.spaces s on s.id = m.space_id
left join deltas d on d.member_id = m.id
group by m.space_id, m.id, s.base_currency;

-- Integrity check for a nightly job: every space must sum to exactly zero. Expect no rows.
create view public.space_balance_violations with (security_invoker = true) as
select space_id, sum(balance_minor) as off_by
from public.member_balances group by space_id having sum(balance_minor) <> 0;
