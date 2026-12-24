// Martin instruction 24 Dec 2026: set James Ingram (#49) to Apprentice from payroll.
// Re-evidences his payroll employmentType row with the apprentice rate pattern
// (£4.30 × 37.5h 2021-22, £4.81 × 37.5h 2022-23) and sets barbers.is_apprentice = true
// (he is a leaver). Dry run by default, idempotent, one hr_audit_log row per change. Never sends email.
//
//   set -a; . ./.env.development.local; set +a
//   node scripts/apply-james-ingram-apprentice.mjs                (dry run)
//   node scripts/apply-james-ingram-apprentice.mjs --apply --hr-approval="Martin instruction 24 Dec 2026" --approved-by=martin@lessthanzerobarbers.com
import pg from "pg"
import { requireHrApproval, auditRecord, requireMergedOnMain } from "./lib/script-gate.mjs"
import { PAYROLL_TYPE_EVIDENCE, PAYROLL_AUTO_SOURCE, PAYROLL_TYPE_ROWS, payrollTypeFor } from "../lib/nmw/payroll-overrides-shared.ts"

const SCRIPT = "apply-james-ingram-apprentice"
const BARBER_ID = 49

if (process.argv.includes("--apply")) {
  requireMergedOnMain("scripts/apply-james-ingram-apprentice.mjs")
  requireMergedOnMain("lib/nmw/payroll-overrides-shared.ts")
}

const row = PAYROLL_TYPE_ROWS.find((p) => p.barberId === BARBER_ID)
const { type, basis } = payrollTypeFor(row.obs)
if (type !== "apprentice") throw new Error(`#${BARBER_ID} does not classify as apprentice: ${basis}`)

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
await client.connect()
const approval = await requireHrApproval(client, process.argv, SCRIPT)
const audit = (r) => auditRecord(client, approval, { ...r, detail: { ...r.detail, source: PAYROLL_AUTO_SOURCE } })
const plan = []
try {
  await client.query("begin")
  const emailBefore = (await client.query("select count(*)::int n from email_log")).rows[0].n
  const { rows: br } = await client.query("select id, name, active, is_apprentice from barbers where id = $1 for update", [BARBER_ID])
  const b = br[0]
  if (!b || b.name !== "James Ingram") throw new Error(`barber #${BARBER_ID} is not James Ingram — refusing`)
  if (b.active) throw new Error(`#${BARBER_ID} is active — apprentice flag is current status; refusing`)

  for (const rowId of row.rowIds) {
    const { rows } = await client.query("select id, barber_id, attr, value, effective_from, evidence from person_attribute_history where id = $1 for update", [rowId])
    const r = rows[0]
    if (!r || r.barber_id !== BARBER_ID || r.attr !== "employmentType" || r.value !== "employed")
      throw new Error(`history #${rowId} is not barber ${BARBER_ID} employmentType=employed — refusing`)
    if (r.evidence?.includes("Established: Apprentice")) {
      plan.push(`type ok  row ${rowId} already Apprentice`)
      continue
    }
    const evidence = `${PAYROLL_TYPE_EVIDENCE}. Established: Apprentice — ${basis}. Note: ${row.note} Previous evidence: ${r.evidence ?? "(none)"}`
    await client.query("update person_attribute_history set evidence = $1 where id = $2", [evidence, rowId])
    if (approval.apply)
      await audit({
        barberId: BARBER_ID,
        entity: "person_attribute_history",
        entityId: rowId,
        action: "employment-type-from-payroll",
        summary: `${b.name}: employment type from payroll = Apprentice (row ${rowId}, from ${r.effective_from.toISOString().slice(0, 10)}) — Martin instruction 24 Dec 2026`,
        detail: { before: { value: r.value, evidence: r.evidence }, after: { value: r.value, evidence }, established: "apprentice", basis },
      })
    plan.push(`type     row ${rowId} Employed → Apprentice (${basis})`)
  }

  if (b.is_apprentice) plan.push(`flag ok  is_apprentice already true`)
  else {
    await client.query("update barbers set is_apprentice = true where id = $1", [BARBER_ID])
    if (approval.apply)
      await audit({ barberId: BARBER_ID, entity: "barber", entityId: BARBER_ID, action: "value-changed", summary: `${b.name}: apprentice flag set from payroll NMW rate pattern — Martin instruction 24 Dec 2026`, detail: { field: "is_apprentice", from: false, to: true, basis } })
    plan.push(`flag     is_apprentice false → true`)
  }

  const emailAfter = (await client.query("select count(*)::int n from email_log")).rows[0].n
  if (emailAfter !== emailBefore) throw new Error("email_log changed inside the run — refusing")
  plan.push(`email_log ${emailBefore} (unchanged)`)

  if (approval.apply) {
    await client.query("commit")
    console.log(`[${SCRIPT}] COMMITTED`)
  } else {
    await client.query("rollback")
    console.log(`[${SCRIPT}] DRY RUN (rolled back)`)
  }
  console.log(plan.join("\n"))
} catch (e) {
  await client.query("rollback").catch(() => {})
  console.error(`[${SCRIPT}] FAILED: ${e.message}`)
  process.exitCode = 1
} finally {
  await client.end()
}
