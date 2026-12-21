-- Reporting loop-back: live crawl intake (Muse Monday crawls -> pipeline).
-- Additive only. No existing row is changed or deleted.
begin;

alter table recruitment_candidates
  add column if not exists crawl_kind text,
  add column if not exists crawl_run_at timestamptz,
  add column if not exists source_ref text,
  add column if not exists source_url text,
  add column if not exists crawl_submission_id text;

alter table recruitment_candidates drop constraint if exists recruitment_candidates_crawl_kind_check;
alter table recruitment_candidates add constraint recruitment_candidates_crawl_kind_check
  check (crawl_kind is null or crawl_kind in ('barbers', 'training', 'apprenticeships'));

create unique index if not exists recruitment_candidates_source_ref_uniq
  on recruitment_candidates (source_ref) where source_ref is not null;
create unique index if not exists recruitment_candidates_source_url_uniq
  on recruitment_candidates (source_url) where source_url is not null;

create table if not exists recruitment_crawl_batches (
  submission_id text primary key,
  crawl text not null check (crawl in ('barbers', 'training', 'apprenticeships')),
  crawled_at timestamptz not null,
  week_commencing date not null,
  accepted integer not null default 0,
  duplicates integer not null default 0,
  body_sha256 text not null,
  received_at timestamptz not null default now()
);

insert into schema_migrations (id, file, checksum, applied_by, description, notes)
values (
  'reporting-loopback',
  'scripts/reporting-loopback.sql',
  'reporting-loopback/1',
  current_user,
  'Crawl intake: candidate crawl/source columns with dedupe indexes, crawl batch ledger',
  'Additive. Existing 15 candidates unchanged.'
)
on conflict (id) do nothing;

commit;
