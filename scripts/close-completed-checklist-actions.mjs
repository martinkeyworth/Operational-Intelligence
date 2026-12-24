// Martin rule 24 Dec 2026: any action marked complete leaves every to-do list.
// Before this fix, ticking the last checklist item never closed the action,
// so it stayed status 'Open' and kept showing in My actions + header counts.
// This one-off closes every action whose checklist is already fully ticked
// (expected: #189, Martin's Barclays action) and records it in hr_audit_log.
// Rows are closed, never deleted: they stay in the governance closed view.
// Never sends email. Idempotent (only touches status <> 'Closed').
//
// Run (only after its PR is merged — --apply refuses otherwise):
//   set -a; . ./.env.development.local; set +a
//   node scripts/close-completed-checklist-actions.mjs                       (dry run)
//   node scripts/close-completed-checklist-actions.mjs --apply --expect-ids=189
import pg from "pg"
import { parseFlag, requireMergedOnMain } from "./lib/script-gate.mjs"

const NAME = "close-completed-checklist-actions"
const argv = process.argv.slice(2)
const apply = argv.includes("--apply")
const expectIds = (parseFlag(argv, "expect-ids") ?? "")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0)
  .sort((a, b) => a - b)

if (apply) {
  requireMergedOnMain("scripts/close-completed-checklist-actions.mjs")
  if (!expectIds.length) {
    console.error(`[${NAME}] REFUSED: --apply needs --expect-ids=<comma list> from the dry run`)
    process.exit(2)
  }
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL })
await client.connect()
try {
  await client.query("begin")
  const { rows } = await client.query(
    `select id, title, status, owner, checklist from actions
      where status <> 'Closed'
        and jsonb_typeof(checklist) = 'array' and jsonb_array_length(checklist) > 0
        and not exists (select 1 from jsonb_array_elements(checklist) e where coalesce((e->>'done')::boolean, false) = false)
      order by id
      for update`,
  )
  const ids = rows.map((r) => r.id)
  for (const r of rows) console.log(`close    #${r.id} (${r.status} → Closed) owner=${r.owner} "${r.title}"`)
  if (!rows.length) console.log("nothing to close")

  if (apply && ids.join(",") !== expectIds.join(",")) {
    throw new Error(`found ids [${ids}] but --expect-ids=[${expectIds}] — re-run the dry run`)
  }

  for (const r of rows) {
    await client.query(`update actions set status = 'Closed', updated_at = now() where id = $1 and status <> 'Closed'`, [r.id])
    const lastTick = (r.checklist ?? []).map((i) => i.doneAt).filter(Boolean).sort().pop() ?? null
    await client.query(
      `insert into hr_audit_log (barber_id, entity, entity_id, action, actor_user_id, actor_name, summary, detail)
       values (null, 'action', $1, 'completed', null, $2, $3, $4::jsonb)`,
      [
        String(r.id),
        `script:${NAME}`,
        `Completed "${r.title}" (all checklist items done)`,
        JSON.stringify({
          before: r.status,
          after: "Closed",
          lastChecklistTickAt: lastTick,
          rule: "Martin 24 Dec 2026: an action marked complete leaves every to-do list",
          script: NAME,
        }),
      ],
    )
  }

  if (apply) {
    await client.query("commit")
    console.log(`[${NAME}] COMMITTED (${rows.length} closed)`)
  } else {
    await client.query("rollback")
    console.log(`[${NAME}] DRY RUN — rolled back`)
  }
} catch (e) {
  await client.query("rollback").catch(() => {})
  console.error(`[${NAME}] FAILED: ${e.message}`)
  process.exitCode = 1
} finally {
  await client.end()
}
