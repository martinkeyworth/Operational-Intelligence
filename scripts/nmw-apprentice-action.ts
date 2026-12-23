/**
 * Creates the HR action to identify every LTZ apprentice (Martin, 23 Dec 2026).
 * Dry run by default (rolls back); pass --apply to commit. Idempotent by title.
 * Writes one actions row + one hr_audit_log row. Sends nothing.
 *
 *   set -a; . ./.env.development.local; set +a
 *   npx tsx scripts/nmw-apprentice-action.ts [--apply]
 */
import pg from "pg"
import { APPRENTICE_AUDIT_ACTION as A } from "../lib/nmw/history-shared"

const APPLY = process.argv.includes("--apply")

async function main() {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
  await c.connect()
  try {
    await c.query("begin")
    const existing = await c.query<{ id: number }>("select id from actions where title = $1 order by id limit 1", [A.title])
    if (existing.rowCount) {
      console.log(`exists #${existing.rows[0].id} — nothing to do`)
      await c.query("rollback")
      return
    }
    const users = await c.query<{ id: string; name: string; email: string }>(
      `select id, name, email from "user" where lower(email) = any($1)`,
      [["luke@lessthanzerobarbers.com", "cosmin@lessthanzerobarbers.com", "martin@lessthanzerobarbers.com"]],
    )
    const who = (k: string) => {
      const u = users.rows.find((r) => r.email.toLowerCase().startsWith(`${k}@`))
      if (!u) throw new Error(`user ${k} missing`)
      return u
    }
    const [owner, ...co] = A.owners.map(who)
    const r = await c.query<{ id: number }>(
      `insert into actions (title, description, function_area, owner, owner_user_id, co_owner_user_ids, priority, status, rag,
         due_date, entry_type, checklist, source_note, created_by_user_id)
       values ($1,$2,$3,$4,$5,$6,$7,'Open','amber',$8,$9,$10::jsonb,$11,$12) returning id`,
      [
        A.title, A.description, A.functionArea, owner.name, owner.id, co.map((u) => u.id), A.priority, A.dueDate, A.entryType,
        JSON.stringify(A.checklist.map((label) => ({ label, done: false }))), A.source, who("martin").id,
      ],
    )
    const id = r.rows[0].id
    await c.query(
      `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
       values (null,'action',$1,'logged-external-instruction',$2,$3::jsonb,null,$4)`,
      [String(id), `Logged instruction as action: ${A.title}`, JSON.stringify({ source: A.source, key: A.key, escalation: "Cosmin (COO) only" }), A.source],
    )
    console.log(`${APPLY ? "created" : "dry run would create"} action #${id}: owner ${owner.name} + ${co.map((u) => u.name).join(", ")}, due ${A.dueDate}`)
    await c.query(APPLY ? "commit" : "rollback")
  } catch (e) {
    await c.query("rollback").catch(() => {})
    throw e
  } finally {
    await c.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
