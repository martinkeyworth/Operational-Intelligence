-- Stage 6: create the historical person record for Finlay Wattam.
-- NOT APPLIED. Run only with Martin's approval, after stage-6-payslip-import.sql.
-- Idempotent: does nothing if a barber named "Finlay Wattam" already exists.
--
-- active = false is deliberate: lib/team.ts resolveBarberForUser lets a new
-- login claim an unlinked ACTIVE record by first name, which would hand his
-- payslips to any future "Finlay". Inactive + no user_id = HR-only, unclaimable.
--
-- ASSUMED / TO CONFIRM before running:
--   :site_name           -> the site he worked at (placeholder below: LTZ Soresby)
--   apprentice_start_date, leaving_date -> unknown; left NULL
--   role                 -> 'Apprentice'

INSERT INTO barbers (name, site_id, role, active, is_apprentice, user_id)
SELECT 'Finlay Wattam', s.id, 'Apprentice', false, true, NULL
FROM sites s
WHERE s.name = 'LTZ Soresby'
  AND NOT EXISTS (SELECT 1 FROM barbers b WHERE lower(trim(b.name)) = 'finlay wattam')
RETURNING id, name, site_id, active, is_apprentice;

INSERT INTO hr_audit_log (barber_id, entity, entity_id, action, summary, actor_name)
SELECT b.id, 'person', b.id::text, 'created', 'Historical person record created for payslip import (stage 6 seed)', 'System'
FROM barbers b
WHERE lower(trim(b.name)) = 'finlay wattam'
  AND NOT EXISTS (
    SELECT 1 FROM hr_audit_log a WHERE a.entity = 'person' AND a.entity_id = b.id::text AND a.action = 'created'
  );
