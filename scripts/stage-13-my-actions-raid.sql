-- Stage 13: My actions truly theirs + 5-day RAID link.
-- STATUS: NOT APPLIED. Additive only (no drops, no data rewrites).
-- Until applied: ageing runs as a read-only dry run, no RAID item is created or
-- linked, payslip oversight resolutions cannot be recorded, and site managers
-- resolve by exact name only.

begin;

-- One row per My actions item that aged into RAID. action_key is the
-- idempotency key: a replay or double run can never create a second RAID item.
create table if not exists action_raid_links (
  id serial primary key,
  action_key text not null unique,
  raid_item_id integer not null references raid_items(id),
  escalation_level smallint not null default 1 check (escalation_level between 0 and 2),
  age_basis text not null check (age_basis in ('due', 'created')),
  age_from date not null,
  created_at timestamptz not null default now(),
  escalated_at timestamptz,
  closed_by_action_at timestamptz,
  reopened_at timestamptz
);
create index if not exists action_raid_links_raid_idx on action_raid_links (raid_item_id);

-- How HR resolved a payslip receipt nobody confirmed in My actions (e.g. the CEO's
-- own). This NEVER records a confirmation on the person's behalf: the payslip's
-- individual side stays unconfirmed in payslip_confirmations.
create table if not exists payslip_receipt_resolutions (
  id serial primary key,
  payslip_id integer not null references apprentice_payslips(id),
  side text not null check (side in ('individual', 'manager')),
  resolution text not null check (resolution in ('confirmed-outside-app', 'waived-by-hr-policy')),
  reason text not null check (length(trim(reason)) >= 10),
  recorded_by_user_id text not null,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now(),
  superseded_at timestamptz
);
create unique index if not exists payslip_receipt_resolutions_live_uniq
  on payslip_receipt_resolutions (payslip_id, side) where superseded_at is null;

-- Structured site managers (replaces free-text name matching when set).
alter table sites add column if not exists manager_user_ids text[];

commit;
