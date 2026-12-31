-- "Confirm with exceptions": the COO's override of a site's weekly confirmation
-- (owner decision 31 Dec 2026). The COO attests the figures as entered and
-- records structured exceptions (e.g. RTB_NOT_RECEIVED with the amount to the
-- penny) instead of the bundled "money collected" statement. The week then
-- feeds the weekly close and board report carrying a red flag that clears only
-- when the site manager's own standard confirmation is recorded.
--
-- New tables only. Additive, idempotent, no data changes; site_confirmations is
-- not altered. Apply with
--   node scripts/apply-migration.mjs scripts/confirm-with-exceptions.sql [--apply]
-- after its PR is merged. Until applied, every override write refuses.
--
-- Both tables are append-only: an override is never edited or deleted, and when
-- the manager later confirms, a clearance row is added beside it (the override
-- and its exceptions stay in the audit history forever). The flag is "active"
-- while the latest override for a site-week has no clearance row.
begin;

create table if not exists site_confirmation_overrides (
  id serial primary key,
  site_id integer not null references sites(id),
  week_ending date not null,
  actor_user_id text not null,
  actor_name text not null,
  actor_email text not null,
  -- Figures as entered when the COO attested them (pence-exact).
  figures_total_pence bigint not null check (figures_total_pence >= 0),
  exceptions jsonb not null
    check (jsonb_typeof(exceptions) = 'array' and jsonb_array_length(exceptions) > 0),
  note text check (note is null or char_length(note) <= 2000),
  -- { figuresAsEntered: true, moneyCollected: false, socialActivityAttested: bool }
  -- The money-collected assertion can never be stored as made on an override.
  assertions jsonb not null
    check (
      (assertions ->> 'figuresAsEntered') = 'true'
      and (assertions ->> 'moneyCollected') = 'false'
      and (assertions ->> 'socialActivityAttested') in ('true', 'false')
    ),
  attestation_version text not null,
  attestation_text text not null,
  created_at timestamptz not null default now()
);

create index if not exists site_confirmation_overrides_site_week
  on site_confirmation_overrides (site_id, week_ending, id desc);
create index if not exists site_confirmation_overrides_week
  on site_confirmation_overrides (week_ending);

create table if not exists site_confirmation_override_clearances (
  id serial primary key,
  override_id integer not null unique references site_confirmation_overrides(id),
  site_id integer not null references sites(id),
  week_ending date not null,
  cleared_by_user_id text not null,
  cleared_by_name text not null,
  cleared_at timestamptz not null default now()
);

create index if not exists site_confirmation_override_clearances_week
  on site_confirmation_override_clearances (week_ending);

create or replace function site_confirmation_override_guard() returns trigger language plpgsql as $$
begin
  raise exception '% rows are never edited or deleted', tg_table_name;
end $$;

drop trigger if exists site_confirmation_overrides_guard on site_confirmation_overrides;
create trigger site_confirmation_overrides_guard before update or delete on site_confirmation_overrides
  for each row execute function site_confirmation_override_guard();

drop trigger if exists site_confirmation_override_clearances_guard on site_confirmation_override_clearances;
create trigger site_confirmation_override_clearances_guard before update or delete on site_confirmation_override_clearances
  for each row execute function site_confirmation_override_guard();

commit;
