-- Individual weekly-pay confirmation + dispute (21 Dec 2026). Additive only.
-- No backfill: every existing week stays Outstanding for the individual.
-- Cash-receipt confirmations are NOT converted into weekly-pay confirmations.
--
-- Database-level enforcement (in addition to the app's server checks):
--   * individual rows must be confirmed by the person's own login (barbers.user_id)
--   * manager rows may never be confirmed by the person themselves
--   * disputes are individual-only
--   * a week can't be recorded before it has ended (Europe/London)
--   * confirmed_at is always the server clock — never pre-dated / pre-confirmed
--   * one live row per person/week/side (existing unique index) — no double confirm

begin;

alter table pay_week_confirmations
  add column if not exists outcome text not null default 'confirmed',
  add column if not exists dispute_reason text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'pay_week_confirmations_outcome_check') then
    alter table pay_week_confirmations add constraint pay_week_confirmations_outcome_check
      check (outcome in ('confirmed', 'disputed')
             and (outcome = 'confirmed' or side = 'individual')
             and (outcome = 'confirmed' or length(btrim(coalesce(dispute_reason, ''))) > 0));
  end if;
end $$;

create or replace function pay_week_confirmations_insert_guard() returns trigger language plpgsql as $$
declare person_user text;
begin
  select user_id into person_user from barbers where id = new.barber_id;
  if new.side = 'individual' and (person_user is null or new.confirmed_by_user_id <> person_user) then
    raise exception 'only the person paid can confirm or dispute their own weekly pay';
  end if;
  if new.side = 'manager' and person_user is not null and new.confirmed_by_user_id = person_user then
    raise exception 'a person cannot confirm their own payment as manager';
  end if;
  if new.week_ending >= (now() at time zone 'Europe/London')::date then
    raise exception 'pay week has not ended yet';
  end if;
  if new.withdrawn_at is not null then
    raise exception 'cannot insert a withdrawn confirmation';
  end if;
  new.confirmed_at := now();
  return new;
end $$;

drop trigger if exists pay_week_confirmations_insert_guard on pay_week_confirmations;
create trigger pay_week_confirmations_insert_guard before insert on pay_week_confirmations
  for each row execute function pay_week_confirmations_insert_guard();

-- Existing update/delete guard, now also freezing outcome + dispute reason.
create or replace function pay_week_confirmations_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'pay_week_confirmations is append-only';
  end if;
  if new.barber_id <> old.barber_id or new.week_ending <> old.week_ending or new.side <> old.side
     or new.confirmed_by_user_id <> old.confirmed_by_user_id or new.confirmed_by_name <> old.confirmed_by_name
     or new.confirmed_at <> old.confirmed_at or new.gross <> old.gross or new.paid <> old.paid
     or new.outcome <> old.outcome or new.dispute_reason is distinct from old.dispute_reason then
    raise exception 'confirmation fields are immutable; withdraw and re-confirm instead';
  end if;
  return new;
end $$;

commit;
