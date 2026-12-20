-- Weekly pay dual confirmation (HMRC audit trail). NOT APPLIED.
-- Additive only. Run once, after Martin approves, then record in schema_migrations.
--
-- One row per confirmation. Individual = "I received the correct payment";
-- manager = "payment was made correctly". Append-only: withdrawal is a column
-- update, never a delete. The app enforces who may confirm each side; the
-- trigger below additionally refuses deletes and edits to confirmer fields.

begin;

create table if not exists pay_week_confirmations (
  id serial primary key,
  barber_id integer not null,
  week_ending date not null check (extract(dow from week_ending) = 6),
  side text not null check (side in ('individual', 'manager')),
  confirmed_by_user_id text not null,
  confirmed_by_name text not null,
  role_label text not null,
  confirmed_at timestamptz not null default now(),
  gross numeric not null,
  paid numeric not null,
  note text,
  withdrawn_at timestamptz,
  withdrawn_by_user_id text,
  withdrawn_by_name text,
  withdraw_reason text
);

create unique index if not exists pay_week_confirmations_one_live
  on pay_week_confirmations (barber_id, week_ending, side) where withdrawn_at is null;
create index if not exists pay_week_confirmations_barber_week
  on pay_week_confirmations (barber_id, week_ending);

create or replace function pay_week_confirmations_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'pay_week_confirmations is append-only';
  end if;
  if new.barber_id <> old.barber_id or new.week_ending <> old.week_ending or new.side <> old.side
     or new.confirmed_by_user_id <> old.confirmed_by_user_id or new.confirmed_by_name <> old.confirmed_by_name
     or new.confirmed_at <> old.confirmed_at or new.gross <> old.gross or new.paid <> old.paid then
    raise exception 'confirmation fields are immutable; withdraw and re-confirm instead';
  end if;
  return new;
end $$;

drop trigger if exists pay_week_confirmations_guard on pay_week_confirmations;
create trigger pay_week_confirmations_guard before update or delete on pay_week_confirmations
  for each row execute function pay_week_confirmations_guard();

commit;
