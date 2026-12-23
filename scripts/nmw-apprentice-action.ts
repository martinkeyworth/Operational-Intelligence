/**
 * HR action for the 6-year apprentice/employed list (Martin, 23 Dec 2026).
 * Creates it if missing, or widens the existing row (found by current or
 * previous title) to the current definition: title, description, all four
 * leaders as owners, checklist. Keeps id, status, due date and history.
 *
 * Dry run by default (rolls back); pass --apply to commit. Idempotent: a
 * second run makes no change. Writes actions + one hr_audit_log row per
 * change. Sends nothing.
 *
 *   set -a; . ./.env.development.local; set +a
 *   npx tsx scripts/nmw-apprentice-action.ts [--apply]
 */
import pg from "pg"
import { APPRENTICE_AUDIT_ACTION as A } from "../lib/nmw/history-shared"

const APPLY = process.argv.includes("--apply")

type Row = { id: number; title: string; description: string | null; owner_user_id: string | null; co_owner_user_ids: string[] | null; checklist: { label: string; done: boolean }[] | null; source_note: string | null }

async function main() {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
  await c.connect()
  try {
    await c.query("begin")
    const users = await c.query<{ id: string; name: string; email: string }>(
      `select id, name, email from "user" where lower(split_part(email,'@',2)) = 'lessthanzerobarbers.com' and lower(split_part(email,'@',1)) = any($1)`,
      [[...A.owners, "martin"]],
    )
    const who = (k: string) => {
      const u = users.rows.find((r) => r.email.toLowerCase().startsWith(`${k}@`))
      if (!u) throw new Error(`user ${k} missing`)
      return u
    }
    const [owner, ...co] = A.owners.map(who)
    const coIds = co.map((u) => u.id)

    const existing = (
      await c.query<Row>(
        `select id, title, description, owner_user_id, co_owner_user_ids, checklist, source_note from actions where title = any($1) order by id limit 1`,
        [[A.title, A.previousTitle]],
      )
    ).rows[0]

    if (!existing) {
      const r = await c.query<{ id: number }>(
        `insert into actions (title, description, function_area, owner, owner_user_id, co_owner_user_ids, priority, status, rag,
           due_date, entry_type, checklist, source_note, created_by_user_id)
         values ($1,$2,$3,$4,$5,$6,$7,'Open','amber',$8,$9,$10::jsonb,$11,$12) returning id`,
        [A.title, A.description, A.functionArea, owner.name, owner.id, coIds, A.priority, A.dueDate, A.entryType,
          JSON.stringify(A.checklist.map((label) => ({ label, done: false }))), A.source, who("martin").id],
      )
      await audit(c, r.rows[0].id, "logged-external-instruction", `Logged instruction as action: ${A.title}`, {})
      console.log(`${APPLY ? "created" : "dry run would create"} action #${r.rows[0].id}`)
      await c.query(APPLY ? "commit" : "rollback")
      return
    }

    // Keep any ticks already made on items whose wording is unchanged.
    const done = new Map((existing.checklist ?? []).map((i) => [i.label, i.done]))
    const checklist = A.checklist.map((label) => ({ label, done: done.get(label) ?? false }))
    const same =
      existing.title === A.title &&
      existing.description === A.description &&
      existing.owner_user_id === owner.id &&
      JSON.stringify([...(existing.co_owner_user_ids ?? [])].sort()) === JSON.stringify([...coIds].sort()) &&
      JSON.stringify((existing.checklist ?? []).map((i) => [i.label, i.done])) === JSON.stringify(checklist.map((i) => [i.label, i.done])) &&
      existing.source_note === A.source
    if (same) {
      console.log(`action #${existing.id} already up to date — nothing to do`)
      await c.query("rollback")
      return
    }
    await c.query(
      `update actions set title=$2, description=$3, owner=$4, owner_user_id=$5, co_owner_user_ids=$6, checklist=$7::jsonb, source_note=$8, updated_at=now() where id=$1`,
      [existing.id, A.title, A.description, owner.name, owner.id, coIds, JSON.stringify(checklist), A.source],
    )
    await audit(c, existing.id, "widened-by-instruction", `Action widened: ${A.title}`, {
      previousTitle: existing.title,
      previousCoOwners: existing.co_owner_user_ids,
      owners: [owner.name, ...co.map((u) => u.name)],
      accountable: A.accountable,
    })
    console.log(`${APPLY ? "updated" : "dry run would update"} action #${existing.id}: owner ${owner.name} + ${co.map((u) => u.name).join(", ")}, due unchanged`)
    await c.query(APPLY ? "commit" : "rollback")
  } catch (e) {
    await c.query("rollback").catch(() => {})
    throw e
  } finally {
    await c.end()
  }
}

async function audit(c: pg.Client, id: number, action: string, summary: string, extra: Record<string, unknown>) {
  await c.query(
    `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
     values (null,'action',$1,$2,$3,$4::jsonb,null,$5)`,
    [String(id), action, summary, JSON.stringify({ source: A.source, key: A.key, escalation: "Cosmin (COO) only", ...extra }), A.source],
  )
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
