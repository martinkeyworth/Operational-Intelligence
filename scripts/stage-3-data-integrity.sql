-- Stage 3 — data integrity. Additive only. Apply ONLY through
-- scripts/apply-migration.mjs, which refuses unless this exact file is on origin/main.
--
-- 1) No-backdating on every confirmation table (extends the NMW pattern).
--    The rule is DATA, not code: confirmation_backdating_policy holds one row per
--    (table, column). Default and seeded mode is 'no-backdating'. Decision action
--    #193 (Cosmin + Luke) may later set 'allow-historical' with a decision
--    reference — no rebuild. Every accepted historical value is logged.
-- 2) retention_runs: append-only evidence of each retention job run.

begin;

create table if not exists confirmation_backdating_policy (
  table_name        text not null,
  column_name       text not null,
  mode              text not null default 'no-backdating'
                    check (mode in ('no-backdating', 'allow-historical')),
  tolerance_seconds integer not null default 600 check (tolerance_seconds between 0 and 3600),
  decision_ref      text,
  note              text,
  changed_by        text not null default current_user,
  changed_at        timestamptz not null default now(),
  primary key (table_name, column_name),
  constraint backdating_policy_needs_decision
    check (mode = 'no-backdating' or (decision_ref is not null and length(trim(decision_ref)) > 0))
);

create table if not exists confirmation_backdating_policy_history (
  id                bigserial primary key,
  op                text not null,
  table_name        text not null,
  column_name       text not null,
  mode              text,
  tolerance_seconds integer,
  decision_ref      text,
  note              text,
  changed_by        text not null default current_user,
  changed_at        timestamptz not null default now()
);

create table if not exists confirmation_backdating_log (
  id             bigserial primary key,
  table_name     text not null,
  column_name    text not null,
  row_data       jsonb not null,
  supplied_value text not null,
  decision_ref   text not null,
  db_user        text not null default current_user,
  logged_at      timestamptz not null default now()
);

create or replace function integrity_append_only() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;

drop trigger if exists confirmation_backdating_policy_history_append_only on confirmation_backdating_policy_history;
create trigger confirmation_backdating_policy_history_append_only
  before update or delete on confirmation_backdating_policy_history
  for each row execute function integrity_append_only();

drop trigger if exists confirmation_backdating_log_append_only on confirmation_backdating_log;
create trigger confirmation_backdating_log_append_only
  before update or delete on confirmation_backdating_log
  for each row execute function integrity_append_only();

create or replace function confirmation_backdating_policy_audit() returns trigger language plpgsql as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  insert into confirmation_backdating_policy_history
    (op, table_name, column_name, mode, tolerance_seconds, decision_ref, note)
  values (tg_op, r.table_name, r.column_name,
          case when tg_op = 'DELETE' then null else r.mode end,
          case when tg_op = 'DELETE' then null else r.tolerance_seconds end,
          r.decision_ref, r.note);
  if tg_op = 'DELETE' then return old; end if;
  new.changed_by := current_user;
  new.changed_at := now();
  return new;
end $$;

drop trigger if exists confirmation_backdating_policy_audit on confirmation_backdating_policy;
create trigger confirmation_backdating_policy_audit
  before insert or update or delete on confirmation_backdating_policy
  for each row execute function confirmation_backdating_policy_audit();

-- Generic guard. tg_argv[0] = column, tg_argv[1] = 'tz' | 'naive'
-- ('naive' = timestamp without time zone, stored as UTC wall time).
-- A missing policy row means 'no-backdating' with 600 s tolerance (fail closed).
create or replace function enforce_no_backdating() returns trigger language plpgsql as $$
declare
  col        text := tg_argv[0];
  naive      boolean := tg_argv[1] = 'naive';
  new_txt    text;
  supplied   timestamptz;
  server_now timestamptz := now();
  p_mode     text;
  p_tol      integer;
  p_ref      text;
begin
  new_txt := to_jsonb(new) ->> col;
  if tg_op = 'UPDATE' and new_txt is not distinct from (to_jsonb(old) ->> col) then
    return new;
  end if;
  if new_txt is null then
    return new;
  end if;

  select mode, tolerance_seconds, decision_ref into p_mode, p_tol, p_ref
    from confirmation_backdating_policy where table_name = tg_table_name and column_name = col;
  if not found then
    p_mode := 'no-backdating';
    p_tol := 600;
  end if;

  if naive then
    supplied := (new_txt::timestamp) at time zone 'UTC';
  else
    supplied := new_txt::timestamptz;
  end if;

  if supplied > server_now + make_interval(secs => p_tol) then
    raise exception 'future-dated %.% (%) refused', tg_table_name, col, new_txt;
  end if;

  if supplied < server_now - make_interval(secs => p_tol) then
    if p_mode = 'allow-historical' then
      insert into confirmation_backdating_log (table_name, column_name, row_data, supplied_value, decision_ref)
      values (tg_table_name, col, to_jsonb(new), new_txt, p_ref);
      return new;
    end if;
    raise exception 'backdating refused: %.% = % is earlier than now (policy no-backdating; see decision action #193)',
      tg_table_name, col, new_txt;
  end if;

  -- Within tolerance: record the database's own clock, not the caller's.
  new := jsonb_populate_record(new, jsonb_build_object(col,
    case when naive then to_jsonb(server_now at time zone 'UTC') else to_jsonb(server_now) end));
  return new;
end $$;

-- pay_week_confirmations: its insert guard forced now() itself, which would make
-- the policy un-configurable. Same checks, timestamp handling moves to the policy.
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
  if new.confirmed_at is null then
    new.confirmed_at := now();
  end if;
  return new;
end $$;

-- One trigger per guarded column. Keep in step with BACKDATING_GUARDS in
-- lib/data-integrity/backdating-shared.ts (a test compares the two).
do $$
declare g record;
begin
  for g in select * from (values
    ('pay_week_confirmations',    'confirmed_at',     'tz'),
    ('payslip_confirmations',     'confirmed_at',     'naive'),
    ('site_confirmations',        'confirmed_at',     'naive'),
    ('subletting_takings',        'confirmed_at',     'tz'),
    ('marketing_confirmations',   'confirmed_at',     'naive'),
    ('training_weeks',            'confirmed_at',     'naive'),
    ('role_confirmations',        'confirmed_at',     'tz'),
    ('confirmation_attestations', 'attested_at',      'tz'),
    ('cadence_attestations',      'attested_at',      'naive'),
    ('learning_plans',            'last_reviewed_at', 'naive'),
    ('hr_audit_log',              'created_at',       'naive')
  ) as t(tbl, col, kind)
  loop
    if to_regclass('public.' || g.tbl) is null then
      raise exception 'expected table % is missing', g.tbl;
    end if;
    execute format('drop trigger if exists %I on %I', 'no_backdating_' || g.col, g.tbl);
    execute format(
      'create trigger %I before insert or update on %I for each row execute function enforce_no_backdating(%L, %L)',
      'no_backdating_' || g.col, g.tbl, g.col, g.kind);
    insert into confirmation_backdating_policy (table_name, column_name, note)
    values (g.tbl, g.col, 'Stage 3 default: no backdating')
    on conflict (table_name, column_name) do nothing;
  end loop;
end $$;

create table if not exists retention_runs (
  id          bigserial primary key,
  run_at      timestamptz not null default now(),
  mode        text not null check (mode in ('dry-run', 'live')),
  approval    text,
  report      jsonb not null,
  purged      jsonb not null default '{}'::jsonb,
  deployment  text
);

drop trigger if exists retention_runs_append_only on retention_runs;
create trigger retention_runs_append_only
  before update or delete on retention_runs
  for each row execute function integrity_append_only();

insert into schema_migrations (id, file, checksum, description, applied_by, notes)
select 'stage-3-data-integrity', 'scripts/stage-3-data-integrity.sql', 'stage-3-data-integrity/1',
       'No-backdating policy + triggers on all confirmation tables; retention run ledger',
       current_user, 'Default no-backdating; configurable via confirmation_backdating_policy (action #193)'
where not exists (select 1 from schema_migrations where id = 'stage-3-data-integrity');

commit;
