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
