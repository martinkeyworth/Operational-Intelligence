-- Contract arrangement receipts (Martin, 23 Dec 2026). Additive only.
--
-- contract_receipts: payments HR record against a payment period for a person
--   on a contract arrangement. Fixed arrangements reconcile expected (fixed amount
--   per period) against these. Percentage arrangements reconcile expected (% x
--   confirmed takings) against the weekly RTB transfer plus these.
--   Append-only: a wrong entry is reversed by a new row with reverses_id set
--   (negative amount), never edited or deleted. Every write is audit-logged.
-- Nothing here sends email.

begin;

create table if not exists contract_receipts (
  id serial primary key,
  barber_id integer not null references barbers(id),
  contract_id integer not null references person_contracts(id),
  period_end date not null,
  received_on date not null,
  amount_pence integer not null check (amount_pence <> 0 and abs(amount_pence) <= 10000000),
  method text not null check (method in ('bank-transfer', 'cash', 'card', 'other')),
  note text check (note is null or length(note) <= 500),
  reverses_id integer references contract_receipts(id),
  recorded_by_user_id text not null,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now(),
  check ((reverses_id is null) = (amount_pence > 0))
);
create index if not exists contract_receipts_barber_idx on contract_receipts (barber_id, period_end);
create unique index if not exists contract_receipts_one_reversal on contract_receipts (reverses_id) where reverses_id is not null;

create or replace function contract_receipts_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'contract_receipts is append-only: record a reversal instead';
end $$;
drop trigger if exists contract_receipts_no_update on contract_receipts;
create trigger contract_receipts_no_update before update or delete on contract_receipts
  for each row execute function contract_receipts_append_only();

commit;
