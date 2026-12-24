// Martin, 24 Dec 2026 — 24-hour pay-confirmation chase goes live.
// HR@ emailed Jake Wright (barber 17) on 24 Dec outside the app: his 8 weeks
// (w/e 24 Oct – 12 Dec) are outstanding and 24-hour reminders start now.
// This logs that email on Jake as the first chase (external request, the same
// record the owner "Log a request sent outside the app" form writes), so the
// app's chase sequence starts from it: the next app chase is the next UK day.
//
// Dry run by default. --apply needs --hr-approval and --approved-by (HR user)
// and the merged version of this file. Idempotent. Sends nothing.
import pg from "pg"
import { requireHrApproval, auditRecord, requireMergedOnMain } from "./lib/script-gate.mjs"

const SCRIPT = "log-jake-24dec-first-pay-chase"
const BARBER_ID = 17
const RULE = "pay-confirm-24h-chase/2026-12-24"
const NOTE =
  "First chase: HR@ emailed Jake on 24 Dec 2026 (outside the app) that his 8 pay weeks (w/e 24 Oct – 12 Dec) are outstanding and that 24-hour reminders start now."

if (process.argv.includes("--apply")) requireMergedOnMain(`scripts/${SCRIPT}.mjs`)

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
await client.connect()
const approval = await requireHrApproval(client, process.argv, SCRIPT)
const out = [approval.apply ? "MODE COMMIT" : "MODE DRY RUN"]
try {
  await client.query("begin")
  const emailBefore = (await client.query("select count(*)::int n from email_log")).rows[0].n
  const b = (await client.query("select id, name from barbers where id = $1", [BARBER_ID])).rows[0]
  if (!b || !/jake/i.test(b.name)) throw new Error(`barber ${BARBER_ID} is not Jake (${b?.name ?? "missing"})`)
  const existing = await client.query(
    `select id from hr_audit_log where barber_id = $1 and entity = 'pay-confirmation-request'
       and action = 'logged-external' and detail->>'chaseRule' = $2`,
    [BARBER_ID, RULE],
  )
  if (existing.rows.length > 0) {
    out.push(`exists  audit #${existing.rows[0].id} (no change)`)
  } else if (approval.apply) {
    await auditRecord(client, approval, {
      barberId: BARBER_ID,
      entity: "pay-confirmation-request",
      entityId: String(BARBER_ID),
      action: "logged-external",
      summary: "Pay-confirmation request sent outside the app (HR@ email, 24 Dec 2026) — first 24-hour chase",
      detail: { note: NOTE, source: "external", sentByApp: false, firstChase: true, chaseRule: RULE, channel: "HR@ email" },
    })
    const id = (await client.query("select max(id)::int id from hr_audit_log")).rows[0].id
    out.push(`logged  audit #${id}: ${b.name}`)
  } else {
    out.push(`would log first chase on ${b.name} (barber ${BARBER_ID})`)
  }
  const emailAfter = (await client.query("select count(*)::int n from email_log")).rows[0].n
  if (emailAfter !== emailBefore) throw new Error("email_log changed inside the run — refusing")
  out.push(`email_log ${emailBefore} (unchanged)`)
  await client.query(approval.apply ? "commit" : "rollback")
  console.log(out.join("\n"))
} catch (e) {
  await client.query("rollback").catch(() => {})
  console.error(`FAILED: ${e.message}`)
  process.exitCode = 1
} finally {
  await client.end()
}
