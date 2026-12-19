-- Stage 16: barber weekly takings — editable RTB + barber attestation.
-- Additive only, no data changes. Safe to re-run.
begin;

-- A barber's own edit of cash RTB / card RTB. While set, the daily rollup keeps
-- the edited figures instead of recomputing them (any mismatch is then shown as
-- a variance and blocks attestation rather than being silently overwritten).
alter table weekly_takings add column if not exists rent_edited_at timestamptz;
alter table weekly_takings add column if not exists rent_edited_by text;

-- The barber's own weekly takings attestation.
alter table confirmation_attestations drop constraint if exists confirmation_attestations_scope_check;
alter table confirmation_attestations add constraint confirmation_attestations_scope_check
  check (scope in ('site-confirmation','takings-manager','takings-barber','payslip-manager','holiday-approval'));

commit;
