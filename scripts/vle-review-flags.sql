-- Monthly VLE review confirmation flags for LTZ apprentices (Martin, 24 Dec 2026). Additive only.
--
-- vle_review_checks: one row per apprentice per VLE check, submitted by Martin's
--   Muse through the signed intake (/api/people/vle-reviews/intake). The VLE shows
--   NO review dates, so the evidence is review number + status + the date the check
--   was made. Never a VLE completion/due date.
--   Append-only: never updated or deleted; a later check supersedes an earlier one.
--   check_date can't be in the future (UK date) — no forward-dating.
-- The monthly flag (confirmed / due / awaiting signup / agreed break / missing) is
-- derived in lib/vle/vle-review-shared.ts. Nothing here sends email.

begin;

create table if not exists vle_review_checks (
  id serial primary key,
  barber_id integer not null references barbers(id),
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  check_date date not null,
  review_number integer check (review_number is null or review_number between 1 and 50),
  review_status text not null check (review_status in ('approved', 'pending', 'not-signed-up')),
  vle_status text check (vle_status is null or length(vle_status) <= 100),
  on_break boolean not null default false,
  source text not null check (length(source) between 3 and 200),
  source_note text check (source_note is null or length(source_note) <= 300),
  submission_id text not null check (length(submission_id) between 6 and 100),
  submitted_by text not null,
  recorded_at timestamptz not null default now(),
  check ((review_status = 'not-signed-up') = (review_number is null)),
  unique (barber_id, submission_id)
);
create index if not exists vle_review_checks_barber_idx on vle_review_checks (barber_id, month, check_date);

create or replace function vle_review_checks_guard() returns trigger language plpgsql as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'vle_review_checks is append-only';
  end if;
  if new.check_date > (now() at time zone 'Europe/London')::date then
    raise exception 'check_date % is in the future', new.check_date;
  end if;
  if new.month > to_char(new.check_date, 'YYYY-MM') then
    raise exception 'month % is after the check date %', new.month, new.check_date;
  end if;
  return new;
end $$;

drop trigger if exists vle_review_checks_guard on vle_review_checks;
create trigger vle_review_checks_guard before insert or update or delete on vle_review_checks
  for each row execute function vle_review_checks_guard();

commit;
