-- Termination invoices (Martin, 23 Dec 2026). Additive only. Nothing here sends or emails anything.
--
-- 1. termination_invoice_counter: single-row counter. The invoice insert locks this row,
--    so concurrent terminations queue and a rolled-back insert also rolls back the number:
--    numbers have no gaps and are never reused.
-- 2. termination_invoices: one per self-employed termination route (unique route_id),
--    lines + totals immutable once written.
-- 3. termination_invoice_payments: append-only payments recorded by HR.
-- 4. invoice_issuer_settings: single-row HR-editable company + bank details. Starts EMPTY:
--    no bank details are invented; the invoice says "to be completed in settings" until HR fill them in.
-- 5. person_debts: debts held outside the app's invoice flow (e.g. invoices raised externally
--    via Tide and passed to a debt recovery agency). Never invoiced again by the app.

begin;

create table if not exists termination_invoice_counter (
  id int primary key check (id = 1),
  last_number int not null check (last_number >= 0)
);
insert into termination_invoice_counter (id, last_number) values (1, 0) on conflict (id) do nothing;

create table if not exists termination_invoices (
  id serial primary key,
  invoice_seq int not null unique check (invoice_seq > 0),
  invoice_number text not null unique,
  route_id int not null unique references breach_routes(id),
  breach_id int not null unique references breaches(id),
  barber_id int not null references barbers(id),
  invoice_date date not null,
  due_date date not null,
  lines jsonb not null,
  total_pence int not null check (total_pence > 0),
  created_by_user_id text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  check (due_date = invoice_date + 7)
);

create or replace function termination_invoices_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'termination_invoices rows cannot be deleted'; end if;
  raise exception 'termination_invoices rows are immutable';
end $$;
drop trigger if exists termination_invoices_immutable on termination_invoices;
create trigger termination_invoices_immutable before update or delete on termination_invoices
  for each row execute function termination_invoices_guard();

create table if not exists termination_invoice_payments (
  id serial primary key,
  invoice_id int not null references termination_invoices(id),
  amount_pence int not null check (amount_pence > 0),
  paid_on date not null,
  bank_reference text not null check (length(bank_reference) between 2 and 80),
  recorded_by_user_id text not null,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now()
);
create index if not exists termination_invoice_payments_invoice on termination_invoice_payments (invoice_id);

create or replace function termination_invoice_payments_guard() returns trigger language plpgsql as $$
declare total int; paid int;
begin
  if tg_op <> 'INSERT' then raise exception 'termination_invoice_payments rows are append-only'; end if;
  select total_pence into total from termination_invoices where id = new.invoice_id for update;
  select coalesce(sum(amount_pence), 0) into paid from termination_invoice_payments where invoice_id = new.invoice_id;
  if paid + new.amount_pence > total then raise exception 'payment exceeds the invoice balance'; end if;
  return new;
end $$;
drop trigger if exists termination_invoice_payments_append_only on termination_invoice_payments;
create trigger termination_invoice_payments_append_only before insert or update or delete on termination_invoice_payments
  for each row execute function termination_invoice_payments_guard();

create table if not exists invoice_issuer_settings (
  id int primary key check (id = 1),
  company_name text,
  address text,
  company_number text,
  vat_number text,
  contact_email text,
  bank_name text,
  account_name text,
  sort_code text check (sort_code is null or sort_code ~ '^\d{2}-\d{2}-\d{2}$'),
  account_number text check (account_number is null or account_number ~ '^\d{8}$'),
  updated_by_name text,
  updated_at timestamptz
);
insert into invoice_issuer_settings (id) values (1) on conflict (id) do nothing;

create table if not exists person_debts (
  id serial primary key,
  barber_id int not null references barbers(id),
  amount_pence int not null check (amount_pence > 0),
  raised_externally boolean not null,
  raised_via text,
  status text not null check (status in ('outstanding', 'with-debt-recovery-agency', 'settled')),
  agency_name text,
  invoice_dates text,
  hr_note text,
  gaps text[] not null default '{}',
  source text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_by_name text,
  updated_at timestamptz
);
create index if not exists person_debts_barber on person_debts (barber_id);

create or replace function person_debts_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'person_debts rows cannot be deleted'; end if;
  if new.barber_id <> old.barber_id or new.amount_pence <> old.amount_pence or new.raised_externally <> old.raised_externally
     or new.source <> old.source or new.created_at <> old.created_at then
    raise exception 'person_debts: only status, agency, invoice dates, HR note and gaps can change';
  end if;
  return new;
end $$;
drop trigger if exists person_debts_guarded on person_debts;
create trigger person_debts_guarded before update or delete on person_debts
  for each row execute function person_debts_guard();

commit;

-- Termination invoice dispatch log (LTZ invoice dispatch).
-- Append-only: one row per dispatch event (emailed, print-and-post,
-- held for HR release, failed). The latest row for an invoice is its
-- current dispatch status. Termination invoices themselves stay
-- immutable, so dispatch state lives here, never as an UPDATE.
create table if not exists termination_invoice_dispatches (
  id serial primary key,
  invoice_id int not null references termination_invoices(id),
  person_id int not null,
  status text not null check (status in ('emailed', 'print-and-post', 'held', 'failed')),
  dispatched_to text,
  dispatched_at timestamptz not null default now(),
  released_by_name text,
  error text,
  created_by_name text
);
create index if not exists termination_invoice_dispatches_invoice on termination_invoice_dispatches(invoice_id, dispatched_at desc);
create or replace function termination_invoice_dispatches_guard() returns trigger language plpgsql as $$
begin
  if tg_op <> 'INSERT' then raise exception 'termination_invoice_dispatches rows are append-only'; end if;
  return new;
end $$;
drop trigger if exists termination_invoice_dispatches_append_only on termination_invoice_dispatches;
create trigger termination_invoice_dispatches_append_only before insert or update or delete on termination_invoice_dispatches
  for each row execute function termination_invoice_dispatches_guard();
