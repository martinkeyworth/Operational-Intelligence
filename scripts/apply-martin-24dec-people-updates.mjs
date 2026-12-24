// Martin instruction 24 Dec 2026 — people record updates.
//   1. Bradley Allott (#55): site LTZ Soresby → LTZ Woodseats; leaving recorded
//      as a resignation (barbers.leaving_date = last payroll payment 29 Oct 2021,
//      plus a lifecycle event active → alumni with reason "Resigned"). The payroll
//      history rows (13 Aug – 29 Oct 2021) are NOT touched.
//   2. Payroll spelling wins: Tom Wood (#29) and James Ingram (#49) — check only;
//      refuses if the stored name differs.
// One transaction, dry run by default, idempotent, one hr_audit_log row per change.
// Never sends email.
//
// Run (only after its PR is merged — --apply refuses otherwise):
//   set -a; . ./.env.development.local; set +a
//   node scripts/apply-martin-24dec-people-updates.mjs                         (dry run)
//   node scripts/apply-martin-24dec-people-updates.mjs --apply --hr-approval="Martin instruction 24 Dec 2026" --approved-by=martin@lessthanzerobarbers.com
import pg from "pg"
import { requireHrApproval, auditRecord, requireMergedOnMain } from "./lib/script-gate.mjs"
import { BRADLEY_UPDATE as B, NAME_CHECKS, MARTIN_24DEC_SOURCE } from "../lib/nmw/payroll-overrides-shared.ts"

const SCRIPT = "apply-martin-24dec-people-updates"
const ACTOR = "martin-instruction-24dec"

if (process.argv.includes("--apply")) {
  requireMergedOnMain("scripts/apply-martin-24dec-people-updates.mjs")
  requireMergedOnMain("lib/nmw/payroll-overrides-shared.ts")
}

const ymd = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
await client.connect()
const approval = await requireHrApproval(client, process.argv, SCRIPT)
const audit = (row) => (approval.apply ? auditRecord(client, approval, { ...row, detail: { ...row.detail, source: MARTIN_24DEC_SOURCE } }) : null)
const plan = []
try {
  await client.query("begin")
  const emailBefore = (await client.query("select count(*)::int n from email_log")).rows[0].n

  for (const c of NAME_CHECKS) {
    const { rows } = await client.query("select name from barbers where id = $1", [c.barberId])
    if (rows.length !== 1 || rows[0].name !== c.name) throw new Error(`name check failed for #${c.barberId}: expected "${c.name}", found ${JSON.stringify(rows[0]?.name)}`)
    plan.push(`name ok  #${c.barberId} ${c.name} — ${c.note} (no change)`)
  }

  const { rows: br } = await client.query("select id, name, site_id, leaving_date, active, user_id from barbers where id = $1 for update", [B.barberId])
  const b = br[0]
  if (!b || b.name !== B.name) throw new Error(`#${B.barberId} is not ${B.name}`)
  if (b.user_id) throw new Error(`${B.name} has a login — refusing`)
  if (b.active) throw new Error(`${B.name} is active — refusing`)

  if (b.site_id === B.toSiteId) plan.push(`site ok  #${b.id} already LTZ Woodseats`)
  else {
    if (b.site_id !== B.fromSiteId) throw new Error(`unexpected site ${b.site_id} for ${B.name}`)
    await client.query("update barbers set site_id = $1 where id = $2", [B.toSiteId, b.id])
    await audit({ barberId: b.id, entity: "barber", entityId: b.id, action: "site-corrected", summary: `${B.name}: site LTZ Soresby → LTZ Woodseats (Martin, 24 Dec 2026)`, detail: { before: { site_id: b.site_id }, after: { site_id: B.toSiteId } } })
    plan.push(`site     #${b.id} ${b.site_id} → ${B.toSiteId}`)
  }

  const curLeave = ymd(b.leaving_date)
  if (curLeave === B.leavingDate) plan.push(`leave ok #${b.id} leaving_date already ${B.leavingDate}`)
  else {
    if (curLeave != null) throw new Error(`${B.name} already has leaving_date ${curLeave} — refusing to overwrite`)
    await client.query("update barbers set leaving_date = $1 where id = $2", [B.leavingDate, b.id])
    await audit({ barberId: b.id, entity: "barber", entityId: b.id, action: "leaving-recorded", summary: `${B.name}: left by resignation; leaving date ${B.leavingDate} = last payroll payment (exact resignation date not stated)`, detail: { before: { leaving_date: null }, after: { leaving_date: B.leavingDate }, leavingReason: B.leavingReason, dateEvidenced: false } })
    plan.push(`leave    #${b.id} leaving_date null → ${B.leavingDate} (Resigned)`)
  }

  const { rows: le } = await client.query("select id from person_lifecycle_events where barber_id = $1 and state = 'alumni' and effective_from = $2", [b.id, B.lifecycleFrom])
  if (le.length) plan.push(`event ok #${b.id} lifecycle alumni already recorded (#${le[0].id})`)
  else {
    const ins = await client.query(
      `insert into person_lifecycle_events (barber_id, episode, state, from_state, effective_from, date_evidenced, evidence, reason, actor_user_id)
       values ($1, 1, 'alumni', 'active', $2, false, $3, $4, $5) returning id`,
      [b.id, B.lifecycleFrom, `Resigned (Martin, 24 Dec 2026). Exact resignation date not stated; dated from the day after the last payroll payment (29 Oct 2021).`, `${B.leavingReason} — ${MARTIN_24DEC_SOURCE}`, ACTOR],
    )
    await audit({ barberId: b.id, entity: "person_lifecycle_events", entityId: ins.rows[0].id, action: "historical-recorded", summary: `${B.name}: lifecycle active → alumni from ${B.lifecycleFrom}, reason Resigned`, detail: { state: "alumni", reason: B.leavingReason } })
    plan.push(`event    #${b.id} lifecycle alumni from ${B.lifecycleFrom} (Resigned) → #${ins.rows[0].id}`)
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
