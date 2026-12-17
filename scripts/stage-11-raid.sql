-- Stage 11: new RAID (Risks, Assumptions, Issues, Dependencies).
-- STATUS: NOT APPLIED. Additive only: creates new tables, never touches `actions`.
-- Apply after approval and before scripts/stage-11-raid-reset.ts (which audits into raid_events).

begin;

create table if not exists raid_items (
  id serial primary key,
  type text not null check (type in ('R','A','I','D')),
  title text not null check (length(btrim(title)) between 1 and 160),
  normalised_title text not null,
  description text not null check (length(btrim(description)) > 0),
  owner_name text not null check (length(btrim(owner_name)) > 0),
  owner_email text not null check (owner_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  area text not null check (area in ('customer','training','people','ops','strategy')),
  site_id integer,
  impact text not null check (impact in ('low','medium','high','critical')),
  severity text not null check (severity in ('low','medium','high','critical')),
  likelihood text check (likelihood in ('low','medium','high','critical')),
  due_date date not null,
  review_date date not null,
  next_retest_date date,
  source jsonb not null,
  source_key text,
  links jsonb not null default '{}'::jsonb,
  next_action text not null check (length(btrim(next_action)) > 0),
  decision_need jsonb not null,
  state text not null default 'open'
    check (state in ('open','assessing','actioning','decision-pending','monitoring','closed','reopened','merged')),
  closure jsonb,
  merged_into_id integer references raid_items(id),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (type <> 'R' or likelihood is not null),
  check (review_date <= due_date),
  check (state <> 'closed' or closure is not null),
  check (state <> 'merged' or merged_into_id is not null)
);

-- A feed exception can only ever have one live RAID item.
create unique index if not exists raid_items_live_source
  on raid_items (source_key) where source_key is not null and state not in ('closed','merged');
-- Same type + normalised title can't be live twice.
create unique index if not exists raid_items_live_title
  on raid_items (type, normalised_title) where state not in ('closed','merged');
create index if not exists raid_items_owner on raid_items (lower(owner_email), state);
create index if not exists raid_items_area on raid_items (area, state);

create table if not exists raid_actions (
  id serial primary key,
  item_id integer not null references raid_items(id),
  text text not null,
  owner text not null,
  due date not null,
  done boolean not null default false,
  done_at timestamptz,
  origin_item_id integer references raid_items(id)
);

create table if not exists raid_decisions (
  id serial primary key,
  item_id integer not null references raid_items(id),
  options jsonb not null,
  decision text not null,
  decision_maker text not null,
  decided_on date not null,
  rationale text not null,
  resulting_actions jsonb not null default '[]'::jsonb,
  origin_item_id integer references raid_items(id),
  recorded_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists raid_retests (
  id serial primary key,
  item_id integer not null references raid_items(id),
  result text not null check (result in ('pass','fail','changed')),
  evidence text not null check (length(btrim(evidence)) > 0),
  actor text not null,
  origin_item_id integer references raid_items(id),
  created_at timestamptz not null default now()
);

-- Append-only audit of every create, transition, decision, retest, escalation, merge,
-- closure and the one-off legacy reset (item_id null).
create table if not exists raid_events (
  id serial primary key,
  item_id integer references raid_items(id),
  actor text not null,
  kind text not null,
  from_state text,
  to_state text,
  reason text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);
create index if not exists raid_events_item on raid_events (item_id, created_at);

create or replace function raid_events_append_only() returns trigger language plpgsql as $$
begin raise exception 'raid_events is append-only'; end $$;
drop trigger if exists raid_events_no_change on raid_events;
create trigger raid_events_no_change before update or delete on raid_events
  for each row execute function raid_events_append_only();

-- No closing by deleting: items are never deleted.
create or replace function raid_items_no_delete() returns trigger language plpgsql as $$
begin raise exception 'raid_items are closed or merged, never deleted'; end $$;
drop trigger if exists raid_items_no_delete on raid_items;
create trigger raid_items_no_delete before delete on raid_items
  for each row execute function raid_items_no_delete();

commit;
