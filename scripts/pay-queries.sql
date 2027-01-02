-- Pay queries ("Query this pay"). Additive only: one new table, no changes to
-- pay_week_confirmations, payslip confirmations or any existing row.
-- Apply with the gate: node scripts/apply-migration.mjs scripts/pay-queries.sql (dry run), then --apply after merge.

begin;

create table if not exists pay_queries (
  id serial primary key,
  barber_id integer not null references barbers(id),
  week_ending date,
  payslip_id integer references apprentice_payslips(id),
  period_label text not null,
  side text not null check (side in ('manager', 'leadership')),
  reason_code text not null check (reason_code in ('hours', 'rate', 'amount-paid', 'holiday-sickness', 'deductions', 'not-received', 'other')),
  details text not null default '' check (char_length(details) <= 1000),
  raised_by_user_id text not null,
  raised_by_name text not null,
  raised_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'resolved')),
  action_id integer,
  resolved_at timestamptz,
  resolved_by_user_id text,
  resolved_by_name text,
  resolution_outcome text check (resolution_outcome in ('corrected', 'no-change', 'explained', 'withdrawn')),
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 1000),
  constraint pay_queries_target check (week_ending is not null or payslip_id is not null),
  constraint pay_queries_resolved_complete check (
    (status = 'open' and resolved_at is null and resolution_outcome is null)
    or (status = 'resolved' and resolved_at is not null and resolved_by_user_id is not null and resolution_outcome is not null and resolution_note is not null)
  ),
  constraint pay_queries_not_self_resolved check (resolved_by_user_id is null or resolved_by_user_id <> raised_by_user_id)
);

create index if not exists pay_queries_barber_idx on pay_queries (barber_id, raised_at desc);
create index if not exists pay_queries_week_idx on pay_queries (barber_id, week_ending) where week_ending is not null;
create index if not exists pay_queries_payslip_idx on pay_queries (payslip_id) where payslip_id is not null;
create index if not exists pay_queries_open_idx on pay_queries (status) where status = 'open';

-- Queries are never deleted, and a resolved query can't be reopened or edited.
create or replace function pay_queries_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'pay_queries rows are never deleted';
  end if;
  if old.status = 'resolved' then
    raise exception 'a resolved pay query cannot be changed';
  end if;
  if new.barber_id <> old.barber_id or new.week_ending is distinct from old.week_ending
     or new.payslip_id is distinct from old.payslip_id or new.side <> old.side
     or new.reason_code <> old.reason_code or new.details <> old.details
     or new.raised_by_user_id <> old.raised_by_user_id or new.raised_at <> old.raised_at then
    raise exception 'what was queried cannot be changed';
  end if;
  return new;
end $$;

drop trigger if exists pay_queries_guard on pay_queries;
create trigger pay_queries_guard before update or delete on pay_queries
  for each row execute function pay_queries_guard();

commit;
