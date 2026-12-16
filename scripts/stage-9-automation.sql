-- Stage 9: automation programme (items 1-11).
-- ADDITIVE ONLY: new tables + indexes + seed rows for the rules-watch sources.
-- No existing table is altered, no existing row is changed, nothing is backfilled.
-- NOT APPLIED. Apply to production only after Martin approves the merge.
-- Rollback: these tables are unused by earlier code, so Vercel Instant Rollback
-- to the Stage 8 deploy is safe with them left in place. Never drop them
-- (they hold audit evidence).

begin;

-- 1. HR payslip intake queue ------------------------------------------------
create table if not exists payslip_intake_items (
  id serial primary key,
  source text not null check (source in ('email', 'upload', 'api')),
  source_ref text,
  received_at timestamp not null default now(),
  file_name text not null,
  file_hash text not null,
  file_size integer not null,
  pdf bytea,
  extracted jsonb,
  detected_barber_id integer references barbers(id),
  detected_name text,
  tax_year text,
  tax_week integer,
  status text not null default 'queued' check (status in ('queued', 'imported', 'rejected', 'duplicate')),
  validation_errors jsonb not null default '[]'::jsonb,
  duplicate_reason text,
  duplicate_of_intake_id integer,
  duplicate_of_payslip_id integer,
  reviewed_by_user_id text,
  reviewed_by_name text,
  reviewed_at timestamp,
  reject_reason text,
  imported_payslip_id integer references apprentice_payslips(id),
  created_at timestamp not null default now(),
  check ((status = 'rejected') = (reject_reason is not null))
);
create index if not exists payslip_intake_status_idx on payslip_intake_items (status);
create index if not exists payslip_intake_hash_idx on payslip_intake_items (file_hash);

-- 2. Weekly apprentice close ------------------------------------------------
create table if not exists apprentice_week_closes (
  id serial primary key,
  barber_id integer not null references barbers(id),
  week_ending date not null,
  status text not null default 'closed' check (status in ('closed', 'reopened')),
  checklist jsonb not null,
  missing jsonb not null default '[]'::jsonb,
  override_reason text,
  override_by_user_id text,
  override_by_name text,
  closed_by_user_id text,
  closed_by_name text not null,
  closed_at timestamp not null default now(),
  reopened_by_name text,
  reopened_at timestamp,
  reopen_reason text,
  constraint apprentice_week_closes_uniq unique (barber_id, week_ending)
);

-- 3. HMRC evidence pack exports (each export also goes in hr_audit_log) ------
create table if not exists hr_evidence_exports (
  id serial primary key,
  barber_id integer not null references barbers(id),
  period_from date not null,
  period_to date not null,
  file_hash text not null,
  counts jsonb not null,
  exported_by_user_id text not null,
  exported_by_name text not null,
  exported_at timestamp not null default now()
);

-- 4. External rules watcher --------------------------------------------------
create table if not exists rule_watch_sources (
  id serial primary key,
  key text not null unique,
  rule_kind text not null check (rule_kind in ('ssp', 'nmw', 'holiday', 'statutory')),
  url text not null,
  title text not null,
  last_checked_at timestamp,
  last_hash text,
  last_status text,
  last_error text
);
create table if not exists rule_change_proposals (
  id serial primary key,
  rule_kind text not null check (rule_kind in ('ssp', 'nmw', 'holiday', 'statutory')),
  source_key text not null,
  source_url text not null,
  source_title text,
  detected_at timestamp not null default now(),
  effective_from date,
  old_values jsonb,
  new_values jsonb not null,
  impact_summary text not null,
  content_hash text not null,
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected')),
  decided_by_user_id text,
  decided_by_name text,
  decided_at timestamp,
  decision_note text,
  applied_ref text,
  check (status <> 'rejected' or decision_note is not null)
);
create unique index if not exists rule_change_proposals_hash_uniq on rule_change_proposals (rule_kind, content_hash);
insert into rule_watch_sources (key, rule_kind, url, title) values
  ('govuk-nmw', 'nmw', 'https://www.gov.uk/api/content/national-minimum-wage-rates', 'GOV.UK National Minimum Wage rates'),
  ('govuk-ssp', 'ssp', 'https://www.gov.uk/api/content/statutory-sick-pay', 'GOV.UK Statutory Sick Pay'),
  ('govuk-holiday', 'holiday', 'https://www.gov.uk/api/content/holiday-entitlement-rights', 'GOV.UK Holiday entitlement'),
  ('govuk-smp', 'statutory', 'https://www.gov.uk/api/content/maternity-pay-leave', 'GOV.UK Statutory Maternity Pay')
on conflict (key) do nothing;

-- 5. Monthly access review --------------------------------------------------
create table if not exists access_reviews (
  id serial primary key,
  period text not null unique,
  due_on date not null,
  status text not null default 'open' check (status in ('open', 'completed')),
  completed_at timestamp,
  completed_by_name text,
  created_at timestamp not null default now()
);
create table if not exists access_review_decisions (
  id serial primary key,
  review_id integer not null references access_reviews(id),
  subject_key text not null,
  snapshot jsonb not null,
  decision text not null check (decision in ('keep', 'change', 'remove')),
  note text,
  decided_by_user_id text not null,
  decided_by_name text not null,
  decided_at timestamp not null default now(),
  approved_by_user_id text,
  approved_by_name text,
  approved_at timestamp,
  change_made_note text,
  constraint access_review_decisions_uniq unique (review_id, subject_key)
);

-- 6. Cadence proof ----------------------------------------------------------
create table if not exists cadence_attestations (
  id serial primary key,
  period_start date not null,
  period_end date not null,
  snapshot jsonb not null,
  note text,
  attested_by_user_id text not null,
  attested_by_name text not null,
  attested_at timestamp not null default now(),
  constraint cadence_attestations_period unique (period_start, period_end)
);

-- 7. Change control / publish gate -------------------------------------------
create table if not exists change_register (
  id serial primary key,
  title text not null,
  description text not null,
  category text not null check (category in ('code', 'hr', 'pay', 'rates', 'access', 'data')),
  requested_by_user_id text not null,
  requested_by_name text not null,
  pr_ref text,
  deploy_ref text,
  has_migration boolean,
  migration_ref text,
  risk text not null check (risk in ('low', 'medium', 'high')),
  rollback_note text,
  approved_by_user_id text,
  approved_by_name text,
  approved_at timestamp,
  approval_note text,
  status text not null default 'draft' check (status in ('draft', 'approved', 'published', 'rejected')),
  rejected_reason text,
  published_by_name text,
  published_at timestamp,
  created_at timestamp not null default now(),
  check (approved_by_user_id is null or approved_by_user_id <> requested_by_user_id)
);

-- 8. Nudge throttling log ---------------------------------------------------
create table if not exists automation_nudges (
  id serial primary key,
  recipient text not null,
  nudge_key text not null,
  channel text not null check (channel in ('email')),
  sent_at timestamp not null default now(),
  detail jsonb
);
create index if not exists automation_nudges_recipient_idx on automation_nudges (recipient, sent_at);

-- 9. Weekly site standards photo evidence ------------------------------------
create table if not exists site_standards_photos (
  id serial primary key,
  site_id integer not null references sites(id),
  week_ending date not null,
  item_key text,
  file_name text not null,
  mime text not null,
  file_size integer not null,
  file_hash text not null,
  data bytea not null,
  uploaded_by_user_id text not null,
  uploaded_by_name text not null,
  uploaded_at timestamp not null default now(),
  deleted_at timestamp
);
create index if not exists site_standards_photos_week_idx on site_standards_photos (site_id, week_ending);
create table if not exists site_standards_reviews (
  id serial primary key,
  site_id integer not null references sites(id),
  week_ending date not null,
  status text not null check (status in ('accepted', 'rejected')),
  reason text,
  reviewed_by_user_id text not null,
  reviewed_by_name text not null,
  reviewed_at timestamp not null default now(),
  superseded_at timestamp,
  check (status = 'accepted' or reason is not null)
);
create unique index if not exists site_standards_reviews_live on site_standards_reviews (site_id, week_ending) where superseded_at is null;

-- 11. Customer loop (Mario) -------------------------------------------------
create table if not exists customer_signals (
  id serial primary key,
  source text not null check (source in ('booksy', 'google', 'wix', 'other')),
  kind text not null check (kind in ('review', 'enquiry', 'booking', 'complaint')),
  site_id integer references sites(id),
  received_on date not null,
  customer_ref text,
  summary text not null,
  external_ref text,
  status text not null default 'open' check (status in ('open', 'actioned', 'closed')),
  owner_email text not null default 'mario@lessthanzerobarbers.com',
  response text,
  actioned_at timestamp,
  actioned_by_name text,
  closed_at timestamp,
  closed_by_name text,
  entered_by_name text not null,
  entry_method text not null check (entry_method in ('manual', 'import')),
  created_at timestamp not null default now()
);
create unique index if not exists customer_signals_ext_uniq on customer_signals (source, external_ref) where external_ref is not null;

insert into hr_audit_log (barber_id, entity, entity_id, action, summary, actor_name)
values (null, 'migration', 'stage-9', 'applied', 'Stage 9 automation tables created (additive, no backfill)', 'Stage 9 migration');

commit;
