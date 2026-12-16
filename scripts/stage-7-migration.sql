-- Stage 7: SSP rule dedupe + apprentice paid holiday entitlement.
-- REVIEW ONLY. Do NOT run against production until Martin approves the merge.
-- Additive except for removing the duplicate £128/week SSP rule.
-- Run in one transaction; it is safe to re-run.

begin;

-- 1. SSP: one rule per effective date. Keep the statutory £123.25/week cap
--    (80% AWE, day one) for 6 Apr 2026 and remove the £128/week duplicate.
delete from ssp_rates
where effective_from = '2026-04-06'
  and weekly_rate::numeric = 128.00
  and exists (
    select 1 from ssp_rates keep
    where keep.effective_from = '2026-04-06' and keep.weekly_rate::numeric = 123.25
  );

-- Any other exact-date duplicates: keep the most recently created row.
delete from ssp_rates a
using ssp_rates b
where a.effective_from = b.effective_from
  and (a.created_at, a.id) < (b.created_at, b.id);

-- Guard: a second rule for the same date can never be created again.
create unique index if not exists ssp_rates_effective_from_uniq on ssp_rates (effective_from);

-- 2. Holiday policy (effective-dated). Defaults: no carry-over of statutory
--    entitlement, protected carry (sickness / family leave) expires 18 months
--    into the next year, booking past accrual = WARN, flag >50% unbooked from 1 Nov.
create table if not exists holiday_policies (
  id serial primary key,
  effective_from date not null unique,
  carry_over_hours numeric not null default 0,
  protected_carry_expiry_months integer not null default 18,
  overdraw text not null default 'warn' check (overdraw in ('warn', 'block')),
  large_balance_pct integer not null default 50,
  note text,
  set_by_name text not null,
  created_at timestamp not null default now()
);

insert into holiday_policies (effective_from, carry_over_hours, protected_carry_expiry_months, overdraw, large_balance_pct, note, set_by_name)
values ('2026-01-01', 0, 18, 'warn', 50, 'Stage 7 default policy', 'Stage 7 migration')
on conflict (effective_from) do nothing;

-- 3. Contracted days per week, effective-dated, set by HR.
create table if not exists apprentice_working_patterns (
  id serial primary key,
  barber_id integer not null,
  effective_from date not null,
  contracted_days numeric not null check (contracted_days > 0 and contracted_days <= 7),
  note text,
  set_by_user_id text,
  set_by_name text not null,
  created_at timestamp not null default now(),
  constraint apprentice_working_patterns_barber_from unique (barber_id, effective_from)
);

-- 4. Closed leave years: archived, never deleted.
create table if not exists holiday_year_closures (
  id serial primary key,
  barber_id integer not null,
  leave_year integer not null,
  entitlement_hours numeric,
  taken_hours numeric not null,
  remaining_hours numeric not null,
  protected_carry_hours numeric not null default 0,
  carried_hours numeric not null,
  lost_hours numeric not null,
  carry_expires_on date,
  snapshot jsonb,
  closed_by_name text not null,
  closed_at timestamp not null default now(),
  constraint holiday_year_closures_barber_year unique (barber_id, leave_year)
);

commit;
