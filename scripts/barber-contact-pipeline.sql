-- Barber contact pipeline (PREVIEW — NOT APPLIED). Needs Martin's approval.
-- Additive only. Existing recruitment_candidates rows are kept; the 7 legacy
-- "Contacted" rows are relabelled "Connected" (no row deleted).

begin;

alter table recruitment_candidates
  add column if not exists handle text,
  add column if not exists channel text,
  add column if not exists location text,
  add column if not exists source_crawl_date date,
  add column if not exists work_liked text,
  add column if not exists shop text,
  add column if not exists pipeline_stage text,
  add column if not exists stage_changed_at timestamptz,
  add column if not exists personnel_barber_id integer,
  add column if not exists candidate_type text;

-- Candidate type drives the functional From/Reply-To mailbox (Martin, 21 Dec).
-- Legacy rows stay NULL (type not set) — never guessed. Mailbox + reply owner
-- are generated from the type so they cannot drift from the routing policy.
alter table recruitment_candidates drop constraint if exists recruitment_candidate_type_check;
alter table recruitment_candidates add constraint recruitment_candidate_type_check
  check (candidate_type is null or candidate_type in
    ('barber-chair','apprentice-placement','training-prospect','employer-academy'));
alter table recruitment_candidates
  add column if not exists sender_mailbox text generated always as (case
    when candidate_type in ('barber-chair','apprentice-placement') then 'hr@lessthanzerobarbers.com'
    when candidate_type in ('training-prospect','employer-academy') then 'training@lessthanzerobarbers.com'
    end) stored,
  add column if not exists reply_owner text generated always as (case
    when candidate_type in ('barber-chair','apprentice-placement') then 'HR (Luke Dilly, Cosmin Șustăr)'
    when candidate_type in ('training-prospect','employer-academy') then 'Training (Ravi Bhachoo)'
    end) stored;

-- Map legacy stage/status onto the new pipeline (mirrors mapLegacyStage).
update recruitment_candidates set pipeline_stage = case
    when status = 'Rejected' then 'Rejected'
    when status = 'Withdrawn' then 'Not interested'
    when stage = 'Contacted' then 'Connected'
    when stage in ('Interview', 'Offer') then 'Interview'
    when stage = 'Hired' then 'Hired'
    else 'Connected' end
  where pipeline_stage is null;

alter table recruitment_candidates
  alter column pipeline_stage set default 'Connected',
  alter column pipeline_stage set not null;

alter table recruitment_candidates drop constraint if exists recruitment_pipeline_stage_check;
alter table recruitment_candidates add constraint recruitment_pipeline_stage_check
  check (pipeline_stage in ('Connected','Interested','Not interested','Interview','Rejected','Hired'));

-- Martin's approval of an exact recipient + exact text. Append-only.
create table if not exists recruitment_outreach_approvals (
  id serial primary key,
  candidate_id integer not null references recruitment_candidates(id),
  channel text not null,
  handle text not null,
  from_mailbox text not null check (from_mailbox in ('hr@lessthanzerobarbers.com','training@lessthanzerobarbers.com')),
  message_text text not null,
  template_version text not null,
  approval_hash text not null,
  approved_by_user_id text not null,
  approved_by_email text not null,
  approved_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by_user_id text,
  sent_at timestamptz,
  sent_by_user_id text,
  sent_note text,
  constraint recruitment_outreach_approver_check check (lower(approved_by_email) = 'martin@lessthanzerobarbers.com')
);
create unique index if not exists recruitment_outreach_one_send
  on recruitment_outreach_approvals (approval_hash) where sent_at is not null;

create or replace function recruitment_outreach_guard() returns trigger as $$
begin
  if tg_op = 'DELETE' then raise exception 'recruitment_outreach_approvals is append-only'; end if;
  if new.approval_hash <> old.approval_hash or new.message_text <> old.message_text
     or new.handle <> old.handle or new.channel <> old.channel or new.from_mailbox <> old.from_mailbox
     or new.approved_by_email <> old.approved_by_email or new.candidate_id <> old.candidate_id then
    raise exception 'approved recipient/text cannot be edited — create a new approval';
  end if;
  if old.sent_at is not null and new.sent_at is distinct from old.sent_at then
    raise exception 'sent record cannot be changed';
  end if;
  if new.sent_at is not null and new.revoked_at is not null then
    raise exception 'revoked approval cannot be marked sent';
  end if;
  return new;
end $$ language plpgsql;

drop trigger if exists recruitment_outreach_guard on recruitment_outreach_approvals;
create trigger recruitment_outreach_guard before update or delete on recruitment_outreach_approvals
  for each row execute function recruitment_outreach_guard();

-- Hire hand-off details captured on Hired; nulls stay nulls (flagged, never defaulted).
create table if not exists recruitment_hire_details (
  candidate_id integer primary key references recruitment_candidates(id),
  job_role text,
  site_id integer,
  manager_user_id text,
  email text,
  emergency_contact_name text,
  emergency_contact_phone text,
  start_date date,
  employment_type text check (employment_type in ('self-employed-split','salaried-training-assessor')),
  barber_split_pct numeric check (barber_split_pct is null or (barber_split_pct > 0 and barber_split_pct <= 80)),
  career_path text,
  updated_at timestamptz not null default now(),
  updated_by_user_id text
);

insert into schema_migrations (id, file, description, applied_by, notes)
values ('barber-contact-pipeline', 'scripts/barber-contact-pipeline.sql',
  'Barber contact pipeline: new stages, outreach approvals (append-only), hire details',
  current_user, 'Legacy Contacted rows relabelled Connected; none deleted')
on conflict (id) do nothing;

commit;
