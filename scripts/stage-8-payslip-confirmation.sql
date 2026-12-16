-- Stage 8: payslip payment confirmation.
-- NOT APPLIED. Run against production only after Martin approves the merge.
-- Purely additive: two new tables + one view. No existing table or row is
-- changed, so every existing payslip (66 at time of writing) starts with NO
-- confirmation rows = unconfirmed on both sides. Nothing is backfilled.

begin;

-- One row per confirmation. A withdrawal stamps withdrawn_* on the row (kept
-- for the audit trail); a fresh confirmation is a new row. The partial unique
-- index means each side can have at most ONE live confirmation, so a second
-- concurrent confirm is refused by the database, not just the app.
create table if not exists payslip_confirmations (
  id serial primary key,
  payslip_id integer not null references apprentice_payslips(id),
  side text not null check (side in ('manager', 'individual')),
  confirmed_by_user_id text not null,
  confirmed_by_name text not null,
  -- How the confirmer qualified: manager | site-manager | hr-fallback | self
  confirmer_basis text not null,
  confirmed_at timestamp not null default now(),
  note text,
  withdrawn_at timestamp,
  withdrawn_by_user_id text,
  withdrawn_by_name text,
  withdraw_reason text,
  check ((withdrawn_at is null) = (withdraw_reason is null))
);

create unique index if not exists payslip_confirmations_live_uniq
  on payslip_confirmations (payslip_id, side) where withdrawn_at is null;
create index if not exists payslip_confirmations_payslip_idx on payslip_confirmations (payslip_id);

-- Per-person payslip settings. no_manager_required marks the top of the
-- hierarchy: their payslips need individual confirmation only. Kept off the
-- barbers table on purpose (many readers select barbers.* and preview builds
-- share this database).
create table if not exists payslip_person_settings (
  barber_id integer primary key references barbers(id),
  no_manager_required boolean not null default false,
  reason text,
  set_by_name text not null,
  set_at timestamp not null default now()
);

-- Seed: the CEO's own staff record is the top of the hierarchy. Selected by
-- the CEO login (lib/access-types.ts CEO_EMAIL), not by name, and only where
-- that record has no manager set.
insert into payslip_person_settings (barber_id, no_manager_required, reason, set_by_name)
select b.id, true, 'Top of hierarchy (CEO) — no line manager', 'Stage 8 migration'
from barbers b
join "user" u on u.id = b.user_id
where lower(u.email) = 'martin@lessthanzerobarbers.com'
  and b.manager_user_id is null
on conflict (barber_id) do nothing;

-- Flat status per payslip, with the field names HR asked for.
create or replace view apprentice_payslip_confirmation_status as
select
  p.id as payslip_id,
  p.barber_id,
  coalesce(s.no_manager_required, false) as manager_not_required,
  m.confirmed_by_name as manager_confirmed_by,
  m.confirmed_at as manager_confirmed_at,
  m.note as manager_confirm_note,
  i.confirmed_by_name as individual_confirmed_by,
  i.confirmed_at as individual_confirmed_at,
  i.note as individual_confirm_note
from apprentice_payslips p
left join payslip_person_settings s on s.barber_id = p.barber_id
left join payslip_confirmations m on m.payslip_id = p.id and m.side = 'manager' and m.withdrawn_at is null
left join payslip_confirmations i on i.payslip_id = p.id and i.side = 'individual' and i.withdrawn_at is null
where p.deleted_at is null;

insert into hr_audit_log (barber_id, entity, entity_id, action, summary, actor_name)
values (null, 'migration', 'stage-8', 'applied',
  'Stage 8 payslip confirmation tables created; all existing payslips start unconfirmed', 'Stage 8 migration');

commit;

-- Verify after applying:
--   select count(*) from payslip_confirmations;                    -- expect 0
--   select * from payslip_person_settings;                         -- expect Martin's record only
--   select count(*) filter (where manager_confirmed_at is null and individual_confirmed_at is null)
--     from apprentice_payslip_confirmation_status;                 -- expect = live payslip count
--
-- Rollback (additive, safe):
--   drop view if exists apprentice_payslip_confirmation_status;
--   drop table if exists payslip_confirmations;
--   drop table if exists payslip_person_settings;
