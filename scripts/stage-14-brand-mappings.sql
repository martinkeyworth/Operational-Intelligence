-- Stage 14: brand mapping overrides.
-- STATUS: NOT APPLIED. Preview-only PR. Do not run until Martin approves go-live.
-- Additive only. Without this table the app uses the built-in rules
-- (site brand label, channel:<brand> dimensions); anything it cannot resolve
-- lands in the explicit "unmapped" queue for Mario/Cosmin, never LTZ.

begin;

create table if not exists brand_mappings (
  id serial primary key,
  subject_type text not null check (subject_type in ('site', 'person', 'feed-account', 'kpi')),
  subject_key text not null,
  bucket text not null check (bucket in ('ltz', 'faf', 'training', 'hr', 'group')),
  note text,
  created_by_user_id text,
  created_at timestamptz not null default now(),
  retired_at timestamptz
);

-- Exactly one live mapping per subject: one brand, never two.
create unique index if not exists brand_mappings_live_uniq
  on brand_mappings (subject_type, subject_key) where retired_at is null;

commit;
