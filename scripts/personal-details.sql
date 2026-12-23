-- Personal details on the person's record (Martin, 23 Dec 2026). Additive only.
-- Existing columns reused: emergency_contact_name, emergency_contact_phone, home_address,
-- date_of_birth. Added: emergency_contact_relationship, ni_number.
-- Nothing is back-filled: a missing value stays NULL and shows as a flagged gap.
-- ni_number stored uppercase, no spaces; HR-only on screen; never written to audit detail.

begin;

alter table barbers add column if not exists emergency_contact_relationship text;
alter table barbers add column if not exists ni_number text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'barbers_ni_number_format') then
    alter table barbers add constraint barbers_ni_number_format
      check (ni_number is null or ni_number ~ '^[A-Z]{2}[0-9]{6}[A-D]$');
  end if;
end $$;

commit;
