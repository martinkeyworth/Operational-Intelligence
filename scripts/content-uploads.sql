-- Staff content uploads (Martin, 24 Dec 2026). Additive only. NOT applied by the PR:
-- Martin applies it at go-live with
--   node scripts/apply-migration.mjs scripts/content-uploads.sql           (dry run)
--   node scripts/apply-migration.mjs scripts/content-uploads.sql --apply   (after merge)
--
-- content_uploads: one row per photo/video a member of staff uploads at /content-upload.
--   Files live in the PRIVATE Vercel Blob store attached to the project and are only
--   served through /api/content-upload/file/<id> to signed-in users (leaders, or the
--   uploader). blob_pathname is unique so a retried record call can't double-count.
--   Uploader name comes from the login, never typed. uploaded_at is the instant;
--   uploaded_on_london is the Europe/London calendar date of that instant.
--   source_kind/source_id link back to the submission that started the upload
--   (a barber's or apprentice's own cut on /today = takings_line_entries.id, or an
--   apprentice's own hours declaration = apprentice_declarations.id). Both null
--   for standalone uploads. service/service_date are copied from that submission.
--   status pipeline: awaiting-grading -> graded -> standard-approved | standard-rejected -> posted.
--   This build only ever writes 'awaiting-grading'; grading tools come later.
-- Nothing here sends email.

begin;

create table if not exists content_uploads (
  id serial primary key,
  barber_id integer references barbers(id),
  uploader_user_id text not null,
  uploader_name text not null check (length(uploader_name) between 1 and 200),
  location text not null check (location in ('soresby', 'woodseats', 'training')),
  site_id integer not null references sites(id),
  note text check (note is null or length(note) <= 300),
  blob_pathname text not null unique check (blob_pathname like 'content-uploads/%'),
  file_url text not null,
  file_name text not null check (length(file_name) between 1 and 200),
  content_type text not null,
  file_type text not null check (file_type in ('photo', 'video')),
  size_bytes bigint not null check (size_bytes > 0),
  status text not null default 'awaiting-grading'
    check (status in ('awaiting-grading', 'graded', 'standard-approved', 'standard-rejected', 'posted')),
  source_kind text check (source_kind is null or source_kind in ('takings-line', 'apprentice-declaration')),
  source_id integer,
  service text check (service is null or length(service) <= 100),
  service_date date,
  uploaded_at timestamptz not null default now(),
  uploaded_on_london date not null default ((now() at time zone 'Europe/London')::date),
  check ((source_kind is null) = (source_id is null))
);

create index if not exists content_uploads_queue_idx on content_uploads (location, status, uploaded_at desc);
create index if not exists content_uploads_uploader_idx on content_uploads (uploader_user_id, uploaded_at desc);
create index if not exists content_uploads_source_idx on content_uploads (source_kind, source_id) where source_kind is not null;

commit;
