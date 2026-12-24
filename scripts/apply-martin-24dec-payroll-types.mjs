// Martin ruling 24 Dec 2026 — payroll precedence, auto-processed.
//   A. Action #191: checklist items the LTZ Barbers Ltd payroll (2020-21 to 2025-26)
//      answers are ticked, source recorded. Items payroll cannot answer stay open.
//      The action itself is not closed by this script.
//   B. Employment types from payroll: every payroll employmentType row is re-evidenced
//      with PAYROLL_TYPE_EVIDENCE and the result (Apprentice when pay = apprentice NMW
//      rate in force × hours, else Employed). Inactive people established as
//      Apprentice get barbers.is_apprentice = true. No-payroll people untouched.
// One transaction, dry run by default, idempotent, one hr_audit_log row per change.
// Never sends email.
//
//   set -a; . ./.env.development.local; set +a
//   node scripts/apply-martin-24dec-payroll-types.mjs                         (dry run)
//   node scripts/apply-martin-24dec-payroll-types.mjs --apply --hr-approval="Martin instruction 24 Dec 2026" --approved-by=martin@lessthanzerobarbers.com
import pg from "pg"
import { requireHrApproval, auditRecord, requireMergedOnMain } from "./lib/script-gate.mjs"
import {
  PAYROLL_TYPE_EVIDENCE,
  PAYROLL_AUTO_SOURCE,
  PAYROLL_TYPE_ROWS,
  CHECKLIST_191_AUTO,
  payrollTypeFor,
} from "../lib/nmw/payroll-overrides-shared.ts"

const SCRIPT = "apply-martin-24dec-payroll-types"
const ACTION_ID = 191

if (process.argv.includes("--apply")) {
  requireMergedOnMain("scripts/apply-martin-24dec-payroll-types.mjs")
  requireMergedOnMain("lib/nmw/payroll-overrides-shared.ts")
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
await client.connect()
const approval = await requireHrApproval(client, process.argv, SCRIPT)
const audit = (row) => (approval.apply ? auditRecord(client, approval, { ...row, detail: { ...row.detail, source: PAYROLL_AUTO_SOURCE } }) : null)
const plan = []
try {
  await client.query("begin")
  const emailBefore = (await client.query("select count(*)::int n from email_log")).rows[0].n

  // ---- A. #191 checklist ----
  const { rows: ar } = await client.query("select id, status, checklist from actions where id = $1 for update", [ACTION_ID])
  if (ar.length !== 1) throw new Error(`action #${ACTION_ID} not found`)
  const before = ar[0].checklist ?? []
  const now = new Date().toISOString()
  const after = before.map((it) => ({ ...it }))
  const ticked = []
  for (const rule of CHECKLIST_191_AUTO) {
    const idx = after.findIndex((it) => it.label.startsWith(rule.prefix))
    if (idx < 0) throw new Error(`#${ACTION_ID}: no checklist item starts with "${rule.prefix}"`)
    if (after[idx].done) {
      plan.push(`tick ok  #${ACTION_ID}[${idx}] already done`)
      continue
    }
    after[idx] = { ...after[idx], done: true, doneBy: PAYROLL_AUTO_SOURCE, doneAt: now, source: PAYROLL_AUTO_SOURCE, answer: rule.answer }
    ticked.push(idx)
    plan.push(`tick     #${ACTION_ID}[${idx}] ${after[idx].label.slice(0, 70)} — ${rule.answer}`)
  }
  if (ticked.length) {
    await client.query("update actions set checklist = $1::jsonb where id = $2", [JSON.stringify(after), ACTION_ID])
    for (const idx of ticked)
      await audit({
        barberId: null,
        entity: "action",
        entityId: ACTION_ID,
        action: "checklist-auto-completed",
        summary: `#${ACTION_ID} item ${idx + 1} completed from payroll: ${after[idx].label.slice(0, 120)}`,
        detail: { index: idx, label: after[idx].label, before: { done: false }, after: { done: true, doneBy: PAYROLL_AUTO_SOURCE, doneAt: now }, answer: after[idx].answer },
      })
  }
  const open = after.map((it, i) => [i, it]).filter(([, it]) => !it.done)
  plan.push(`#${ACTION_ID} status ${ar[0].status} (unchanged); ${after.length - open.length}/${after.length} done, ${open.length} open`)

  // ---- B. employment types from payroll ----
  for (const p of PAYROLL_TYPE_ROWS) {
    const { type, basis } = payrollTypeFor(p.obs)
    const label = type === "apprentice" ? "Apprentice" : "Employed"
    const { rows: br } = await client.query("select id, name, active, is_apprentice from barbers where id = $1 for update", [p.barberId])
    const b = br[0]
    if (!b) throw new Error(`barber #${p.barberId} (${p.name}) not found`)
    for (const rowId of p.rowIds) {
      const { rows } = await client.query("select id, barber_id, attr, value, effective_from, evidence from person_attribute_history where id = $1 for update", [rowId])
      const r = rows[0]
      if (!r || r.barber_id !== p.barberId || r.attr !== "employmentType" || r.value !== "employed")
        throw new Error(`history #${rowId} is not barber ${p.barberId} employmentType=employed — refusing`)
      if (r.evidence?.startsWith(PAYROLL_TYPE_EVIDENCE)) {
        plan.push(`type ok  #${p.barberId} ${b.name} row ${rowId} already payroll-evidenced`)
        continue
      }
      const evidence = `${PAYROLL_TYPE_EVIDENCE}. Established: ${label} — ${basis}.${p.note ? ` Note: ${p.note}` : ""} Previous evidence: ${r.evidence ?? "(none)"}`
      await client.query("update person_attribute_history set evidence = $1 where id = $2", [evidence, rowId])
      await audit({
        barberId: p.barberId,
        entity: "person_attribute_history",
        entityId: rowId,
        action: "employment-type-from-payroll",
        summary: `${b.name}: employment type from payroll = ${label} (row ${rowId}, from ${r.effective_from.toISOString().slice(0, 10)})`,
        detail: { before: { value: r.value, evidence: r.evidence }, after: { value: r.value, evidence }, established: type, basis },
      })
      plan.push(`type     #${p.barberId} ${b.name} row ${rowId} → ${label} (${basis})`)
    }
    if (type === "apprentice") {
      if (b.is_apprentice) plan.push(`flag ok  #${p.barberId} ${b.name} is_apprentice already true`)
      else if (b.active) plan.push(`flag no  #${p.barberId} ${b.name} active (current status not apprentice) — flag left false`)
      else {
        await client.query("update barbers set is_apprentice = true where id = $1", [b.id])
        await audit({ barberId: b.id, entity: "barber", entityId: b.id, action: "value-changed", summary: `${b.name}: apprentice flag set from payroll NMW rate pattern`, detail: { field: "is_apprentice", from: false, to: true, basis } })
        plan.push(`flag     #${p.barberId} ${b.name} is_apprentice false → true`)
      }
    }
  }

  const emailAfter = (await client.query("select count(*)::int n from email_log")).rows[0].n
  if (emailAfter !== emailBefore) throw new Error("email_log changed inside the run — refusing")
  plan.push(`email_log ${emailBefore} (unchanged)`)
  plan.push("open #191 items:")
  for (const [i, it] of open) plan.push(`  [${i}] ${it.label}`)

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
