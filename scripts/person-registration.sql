-- New-person registration (People → Register new person). Additive only.
-- NOT APPLIED by this PR: apply through scripts/apply-migration.mjs after the owner merges.
--
-- New personal-details fields (HR-only, audit-logged like the existing section):
--   qualifications_held   one qualification per line
--   right_to_work_seen    evidence seen yes/no (null = not answered)
--   right_to_work_seen_on date the evidence was seen
--   training_requirement  e.g. "Level 2 required" / "none"
-- Registration state:
--   registration_status   'incomplete' | 'complete'; NULL for every existing record
--                         (records created before this feature are untouched and not re-flagged)
-- Nothing is back-filled.

begin;

alter table barbers add column if not exists qualifications_held text;
alter table barbers add column if not exists right_to_work_seen boolean;
alter table barbers add column if not exists right_to_work_seen_on date;
alter table barbers add column if not exists training_requirement text;
alter table barbers add column if not exists registration_status text;
alter table barbers add column if not exists registration_completed_at timestamptz;
alter table barbers add column if not exists registration_completed_by text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'barbers_registration_status_check') then
    alter table barbers add constraint barbers_registration_status_check
      check (registration_status is null or registration_status in ('incomplete', 'complete'));
  end if;
  -- A date seen can only exist when the evidence is recorded as seen.
  if not exists (select 1 from pg_constraint where conname = 'barbers_right_to_work_date_check') then
    alter table barbers add constraint barbers_right_to_work_date_check
      check (right_to_work_seen_on is null or right_to_work_seen is true);
  end if;
  -- Complete means every completion field is present (personal ones checked in the app too).
  if not exists (select 1 from pg_constraint where conname = 'barbers_registration_complete_check') then
    alter table barbers add constraint barbers_registration_complete_check
      check (registration_status is distinct from 'complete' or (
        right_to_work_seen is true and right_to_work_seen_on is not null
        and coalesce(btrim(qualifications_held), '') <> ''
        and coalesce(btrim(training_requirement), '') <> ''
        and coalesce(btrim(emergency_contact_name), '') <> ''
        and coalesce(btrim(emergency_contact_relationship), '') <> ''
        and coalesce(btrim(emergency_contact_phone), '') <> ''
        and coalesce(btrim(home_address), '') <> ''
        and ni_number is not null
        and date_of_birth is not null));
  end if;
end $$;

commit;
