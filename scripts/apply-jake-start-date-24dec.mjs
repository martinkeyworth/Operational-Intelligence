// Martin instruction 24 Dec 2026: Luke Dilly (HR) confirmed Jake Wright's start date is 20 Oct 2026.
// Corrects barbers.apprentice_start_date 2026-10-26 → 2026-10-20 (start_date is already 2026-10-20).
// The old value is kept in hr_audit_log as superseded. Dry run by default, idempotent. Never sends email.
//
//   set -a; . ./.env.development.local; set +a
//   node scripts/apply-jake-start-date-24dec.mjs                (dry run)
//   node scripts/apply-jake-start-date-24dec.mjs --apply --hr-approval="Martin instruction 24 Dec 2026" --approved-by=martin@lessthanzerobarbers.com
import pg from "pg"
import { requireHrApproval, auditRecord, requireMergedOnMain } from "./lib/script-gate.mjs"

const SCRIPT = "apply-jake-start-date-24dec"
const BARBER_ID = 17
const OLD = "2026-10-26"
const NEW = "2026-10-20"
const SOURCE = "Luke Dilly (HR), confirmed 24 Dec 2026"
const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null)

if (process.argv.includes("--apply")) {
  requireMergedOnMain("scripts/apply-jake-start-date-24dec.mjs")
  requireMergedOnMain("lib/nmw/history-shared.ts")
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
await client.connect()
const approval = await requireHrApproval(client, process.argv, SCRIPT)
const plan = []
try {
  await client.query("begin")
  const emailBefore = (await client.query("select count(*)::int n from email_log")).rows[0].n
  const { rows } = await client.query(
    "select id, name, start_date, apprentice_start_date, is_apprentice from barbers where id = $1 for update",
    [BARBER_ID],
  )
  const b = rows[0]
  if (!b || b.name !== "Jake Wright") throw new Error(`barber #${BARBER_ID} is not Jake Wright — refusing`)
  const current = iso(b.apprentice_start_date)
  if (current === NEW) {
    plan.push(`ok       apprentice_start_date already ${NEW}`)
  } else if (current !== OLD) {
    throw new Error(`apprentice_start_date is ${current}, expected ${OLD} — refusing`)
  } else {
    await client.query("update barbers set apprentice_start_date = $1 where id = $2", [NEW, BARBER_ID])
    if (approval.apply)
      await auditRecord(client, approval, {
        barberId: BARBER_ID,
        entity: "barbers",
        entityId: BARBER_ID,
        action: "apprentice-start-date-corrected",
        summary: `${b.name}: apprenticeship start ${OLD} → ${NEW} (${SOURCE}); ${OLD} superseded`,
        detail: {
          before: { apprentice_start_date: OLD },
          after: { apprentice_start_date: NEW },
          superseded: { apprentice_start_date: OLD, status: "superseded" },
          source: SOURCE,
          quote: "His start date was 20th of October",
          answers: "Apprenticeship record note 'HR to confirm which date is right' — answered: 20 Oct 2026",
        },
      })
    plan.push(`change   apprentice_start_date ${OLD} → ${NEW}`)
  }
  const sd = iso(b.start_date)
  plan.push(sd === NEW ? `ok       start_date already ${NEW}` : `NOTE     start_date is ${sd} (not changed)`)

  const emailAfter = (await client.query("select count(*)::int n from email_log")).rows[0].n
  if (emailAfter !== emailBefore) throw new Error("email_log changed — refusing")
  await client.query(approval.apply ? "commit" : "rollback")
  console.log(`${approval.apply ? "APPLIED" : "DRY RUN (rolled back)"} — ${SCRIPT}`)
  for (const p of plan) console.log("  " + p)
  console.log(`  email_log ${emailBefore} (unchanged)`)
} catch (e) {
  await client.query("rollback").catch(() => {})
  console.error(e.message)
  process.exitCode = 1
} finally {
  await client.end()
}
