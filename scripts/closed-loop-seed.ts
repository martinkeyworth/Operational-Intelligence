/**
 * Closed-loop seed (22 Dec 2026). Dry run by default; pass --apply to write.
 * Idempotent: re-running inserts nothing that already exists.
 *
 *   set -a; . ./.env.development.local; set +a
 *   npx tsx scripts/closed-loop-seed.ts            # dry run (rolls back)
 *   npx tsx scripts/closed-loop-seed.ts --apply    # commit
 */
import { readFileSync } from "node:fs"
import pg from "pg"
import { CLOSED_LOOP_ACTIONS, CLOSED_LOOP_SOURCE, JAKE_PAIR_DUE, JAKE_WEEK, nextMondayAfter } from "../lib/closed-loop-shared"
import { normaliseTitle } from "../lib/raid/raid-shared"

const APPLY = process.argv.includes("--apply")
const ACTOR = "Martin instruction 21 Dec (closed-loop build)"

async function main() {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
  await c.connect()
  const log: string[] = []
  try {
    await c.query("begin")
    const cols = await c.query(
      "select column_name from information_schema.columns where table_name='actions' and column_name = any($1)",
      [["co_owner_user_ids", "external_reference", "checklist", "source_note"]],
    )
    if (cols.rowCount !== 4) {
      if (APPLY) throw new Error("Migration scripts/closed-loop-actions.sql not applied")
      const sql = readFileSync("scripts/closed-loop-actions.sql", "utf8").replace(/^\s*(BEGIN|COMMIT);\s*$/gim, "")
      await c.query(sql)
      log.push("dry run: migration applied inside the rolled-back transaction")
    }

    const users = await c.query<{ id: string; name: string; email: string }>(
      `select id, name, email from "user" where lower(email) = any($1)`,
      [["luke@lessthanzerobarbers.com", "cosmin@lessthanzerobarbers.com", "mario@lessthanzerobarbers.com", "martin@lessthanzerobarbers.com"]],
    )
    const who = (k: string) => {
      const u = users.rows.find((r) => r.email.toLowerCase().startsWith(`${k}@`))
      if (!u) throw new Error(`user ${k} missing`)
      return u
    }

    const actionIds: Record<string, number> = {}
    for (const a of CLOSED_LOOP_ACTIONS) {
      const existing = await c.query<{ id: number }>("select id from actions where title = $1 order by id limit 1", [a.title])
      if (existing.rowCount) {
        actionIds[a.key] = existing.rows[0].id
        log.push(`action exists #${existing.rows[0].id}: ${a.key}`)
        continue
      }
      const [owner, ...co] = a.owners.map(who)
      const r = await c.query<{ id: number }>(
        `insert into actions (title, description, function_area, owner, owner_user_id, co_owner_user_ids, priority, status, rag,
           due_date, entry_type, checklist, source_note, created_by_user_id)
         values ($1,$2,$3,$4,$5,$6,$7,'Open','amber',$8,$9,$10::jsonb,$11,$12) returning id`,
        [
          a.title, a.description, a.functionArea, owner.name, owner.id, co.map((u) => u.id), a.priority, a.dueDate, a.entryType,
          JSON.stringify(a.checklist.map((label) => ({ label, done: false }))), CLOSED_LOOP_SOURCE, who("martin").id,
        ],
      )
      actionIds[a.key] = r.rows[0].id
      log.push(`action created #${r.rows[0].id}: ${a.key} owner ${owner.name}${co.length ? ` + ${co.map((u) => u.name).join(", ")}` : ""} due ${a.dueDate}`)
      await c.query(
        `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
         values (null,'action',$1,'logged-external-instruction',$2,$3::jsonb,null,$4)`,
        [String(r.rows[0].id), `Logged instruction as action: ${a.title}`, JSON.stringify({ source: CLOSED_LOOP_SOURCE, key: a.key }), ACTOR],
      )
    }

    // RAID issue for the Rossco matter.
    for (const a of CLOSED_LOOP_ACTIONS.filter((x) => x.raid)) {
      const raid = a.raid!
      const norm = normaliseTitle(raid.title)
      const ex = await c.query("select id from raid_items where type='I' and normalised_title=$1 and state not in ('closed','merged')", [norm])
      if (ex.rowCount) { log.push(`raid exists #${ex.rows[0].id}: ${raid.title}`); continue }
      const [owner, ...co] = raid.owners.map(who)
      const r = await c.query<{ id: number }>(
        `insert into raid_items (type,title,normalised_title,description,owner_name,owner_email,area,impact,severity,due_date,review_date,
           source,links,next_action,decision_need,state,created_by)
         values ('I',$1,$2,$3,$4,$5,'people','high','high',$6,$7,$8::jsonb,$9::jsonb,$10,$12::jsonb,'open',$11) returning id`,
        [
          raid.title, norm,
          `${a.description} Joint owners: ${[owner, ...co].map((u) => u.name).join(" and ")}. Tracked as governance action #${actionIds[a.key]}.`,
          owner.name, owner.email, a.dueDate, "2026-12-24",
          JSON.stringify({ kind: "audit", detail: `closed-loop:${a.key}` }),
          JSON.stringify({ project: `closed-loop:action:${actionIds[a.key]}` }),
          `Complete governance action #${actionIds[a.key]} and record the reference: /governance?focus=${actionIds[a.key]}`,
          ACTOR,
          JSON.stringify({ by: owner.name, what: "Report made and police / Action Fraud reference recorded on the action." }),
        ],
      )
      log.push(`raid created #${r.rows[0].id}: ${raid.title}`)
    }

    // Jake w/e 12 Dec pay-confirmation pair, mirroring I-004..I-017 (incl. ageing links).
    const tpl = await c.query(
      `select r.*, l.escalation_level, l.age_basis from raid_items r
         left join action_raid_links l on l.raid_item_id = r.id
       where r.source->>'detail' = any($1) order by r.id`,
      [["my-actions:pay-individual:17:2026-12-05", "my-actions:pay-manager:17:2026-12-05"]],
    )
    if (tpl.rowCount !== 2) throw new Error("Jake w/e 05 Dec template pair not found")
    for (const t of tpl.rows) {
      const detail = String(t.source.detail).replace("2026-12-05", JAKE_WEEK)
      const actionKey = detail.replace(/^my-actions:/, "")
      const ex = await c.query("select id from raid_items where source->>'detail' = $1", [detail])
      if (ex.rowCount) { log.push(`raid exists #${ex.rows[0].id}: ${detail}`); continue }
      const title = String(t.title).replace("2026-12-05", JAKE_WEEK)
      const r = await c.query<{ id: number }>(
        `insert into raid_items (type,title,normalised_title,description,owner_name,owner_email,area,impact,severity,due_date,review_date,
           source,links,next_action,decision_need,state,created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,$15::jsonb,'open',$16) returning id`,
        [
          t.type, title, normaliseTitle(title), String(t.description).replaceAll("2026-12-05", JAKE_WEEK), t.owner_name, t.owner_email,
          t.area, t.impact, t.severity, JAKE_PAIR_DUE, "2026-12-25",
          JSON.stringify({ kind: "audit", detail }), JSON.stringify({ project: detail }),
          String(t.next_action).replace("2026-12-05", JAKE_WEEK), t.decision_need ? JSON.stringify(t.decision_need) : null, ACTOR,
        ],
      )
      const link = await c.query("select 1 from action_raid_links where action_key = $1", [actionKey])
      if (!link.rowCount) {
        await c.query(
          `insert into action_raid_links (action_key, raid_item_id, escalation_level, age_basis, age_from, created_at)
           values ($1,$2,$3,$4,$5,now())`,
          [actionKey, r.rows[0].id, t.escalation_level ?? 1, t.age_basis ?? "created", JAKE_WEEK],
        )
      }
      log.push(`raid created #${r.rows[0].id}: ${title} (${t.owner_name})`)
    }

    // KPI governance actions with no due date fall due the Monday after they were raised.
    const undated = await c.query<{ id: number; title: string; raised: string }>(
      `select id, title, to_char((created_at at time zone 'UTC') at time zone 'Europe/London','YYYY-MM-DD') raised
         from actions where status <> 'Closed' and due_date is null and created_by_user_id is null and entry_type = 'Action'
         order by id`,
    )
    for (const a of undated.rows) {
      const due = nextMondayAfter(a.raised)
      await c.query("update actions set due_date = $1, updated_at = now() where id = $2 and due_date is null", [due, a.id])
      await c.query(
        `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
         values (null,'action',$1,'due-date-set',$2,$3::jsonb,null,$4)`,
        [String(a.id), `Due date set to ${due} (following Monday)`, JSON.stringify({ raised: a.raised, due }), ACTOR],
      )
      log.push(`due date #${a.id} -> ${due}: ${a.title}`)
    }

    if (APPLY) {
      await c.query("commit")
      log.push("COMMITTED")
    } else {
      await c.query("rollback")
      log.push("DRY RUN — rolled back (pass --apply to write)")
    }
  } catch (e) {
    await c.query("rollback").catch(() => {})
    throw e
  } finally {
    await c.end()
  }
  console.log(log.join("\n"))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
