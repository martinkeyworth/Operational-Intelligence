// Payroll overrides — Martin ruling 24 Dec 2026: where LTZ Barbers Ltd payroll
// contradicts an earlier statement on a person's record, payroll wins.
// Source: "Payroll — LTZ Barbers Ltd Employee Pay Details (printed 23 Dec 2026);
// Martin ruling 24 Dec 2026: payroll overrides".
//
// All facts and operations live in lib/nmw/payroll-overrides-shared.ts (also
// used by the app's NMW mirror and the tests), so code and DB agree.
//
// What it does (one transaction, dry run by default):
//   - creates the basic inactive record "Bradley Allott" (LTZ Soresby, external, no login);
//   - deletes ONLY the record(s) Martin named under his standing rule of 24 Dec
//     2026 (no payroll + no revenue/RTB data = removed): Adam Guest (#45).
//     Refuses if the row changed, has a login, or anything still references it;
//     the full old row is written to hr_audit_log first (action 'deleted');
//   - removes history rows that contradict payroll ONLY if their stored
//     barber/attr/effective_from still match (old row kept in hr_audit_log);
//   - inserts payroll-derived employmentType rows (date_evidenced = false for
//     payment-derived dates; uncertain dates say UNCERTAIN in the evidence);
//   - writes one audit row per person for anything the model cannot hold:
//     'payroll-flag' when HR must act (uncertain ends, payslip/payroll
//     conflicts), 'payroll-note' when not (e.g. Luke's £323.23 holiday pay);
//   - appends HR checklist items to action #191.
// Never sends email, never touches payslips, confirmations, pay rates or logins.
// Idempotent: people matched by name, history by (barber, attr, effective_from),
// flags by (entity, entity_id, action), checklist items by label.
//
// Run (only after its PR is merged — --apply refuses otherwise):
//   set -a; . ./.env.development.local; set +a
//   node scripts/apply-payroll-overrides-2026-12-24.mjs                      (dry run)
//   node scripts/apply-payroll-overrides-2026-12-24.mjs --apply --hr-approval="Martin ruling 24 Dec 2026: payroll overrides" --approved-by=martin@lessthanzerobarbers.com
import pg from "pg"
import { requireHrApproval, auditRecord, requireMergedOnMain } from "./lib/script-gate.mjs"
import {
  PAYROLL_SOURCE,
  PAYROLL_NEW_PEOPLE,
  PAYROLL_DELETE_PEOPLE,
  PAYROLL_SUPERSEDE,
  PAYROLL_HISTORY_INSERTS,
  PAYROLL_FLAGS,
  PAYROLL_CHECKLIST_ACTION_ID,
  PAYROLL_CHECKLIST_ADDITIONS,
  payrollSummary,
} from "../lib/nmw/payroll-overrides-shared.ts"

const SCRIPT = "apply-payroll-overrides-2026-12-24"
const ACTOR = "martin-ruling-payroll-overrides"
const REASON = `${PAYROLL_SOURCE} — historical fact recorded now, not backdated`

if (process.argv.includes("--apply")) {
  requireMergedOnMain("scripts/apply-payroll-overrides-2026-12-24.mjs")
  requireMergedOnMain("lib/nmw/payroll-overrides-shared.ts")
}

const ymd = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
await client.connect()
const approval = await requireHrApproval(client, process.argv, SCRIPT)
const plan = []
const audit = (row) => (approval.apply ? auditRecord(client, approval, { ...row, detail: { ...row.detail, source: PAYROLL_SOURCE } }) : null)
try {
  await client.query("begin")

  const ids = new Map()
  for (const p of PAYROLL_NEW_PEOPLE) {
    const { rows } = await client.query("select id from barbers where lower(name) = lower($1)", [p.name])
    if (rows.length > 1) throw new Error(`more than one record named ${p.name}`)
    if (rows.length) {
      ids.set(p.name, rows[0].id)
      plan.push(`exists   ${p.name} (#${rows[0].id})`)
      continue
    }
    const ins = await client.query(
      `insert into barbers (name, site_id, role, active, is_apprentice) values ($1, $2, $3, false, false) returning id`,
      [p.name, p.siteId, p.role],
    )
    ids.set(p.name, ins.rows[0].id)
    plan.push(`create   ${p.name} (#${ins.rows[0].id}) role=${p.role} inactive, no login`)
    await audit({ barberId: ins.rows[0].id, entity: "barber", entityId: ins.rows[0].id, action: "created-historical", summary: `Basic historical record created from payroll: ${p.name}`, detail: { note: p.note, inactive: true, login: false } })
  }

  // Martin-named deletions only (standing rule 24 Dec 2026). Guarded: the row
  // must still match by id + name, have no login, no history rows, and no
  // foreign-key references. The full old row is kept in hr_audit_log.
  const fks = (
    await client.query(`select tc.table_name, kcu.column_name
      from information_schema.table_constraints tc
      join information_schema.key_column_usage kcu on tc.constraint_name = kcu.constraint_name
      join information_schema.constraint_column_usage ccu on tc.constraint_name = ccu.constraint_name
      where tc.constraint_type = 'FOREIGN KEY' and ccu.table_name = 'barbers' and ccu.column_name = 'id'`)
  ).rows
  for (const p of PAYROLL_DELETE_PEOPLE) {
    const { rows } = await client.query("select * from barbers where id = $1", [p.barberId])
    if (!rows.length) {
      plan.push(`gone     ${p.name} (#${p.barberId}) already deleted`)
      continue
    }
    const old = rows[0]
    if (old.name !== p.name) throw new Error(`barber #${p.barberId} is "${old.name}", not "${p.name}" — refusing`)
    if (old.user_id) throw new Error(`${p.name} has a login — refusing`)
    // Refined rule (Martin 24 Dec): anything recorded — payroll, takings/RTB,
    // debts, sublet/contract rows, live actions — keeps the record. Only the
    // append-only audit trail (hr_audit_log) is not counted; it is kept.
    const refs = []
    const cols = new Map(fks.map((f) => [`${f.table_name}.${f.column_name}`, f]))
    for (const r of (await client.query(`select c.table_name, c.column_name from information_schema.columns c
        join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
        where c.table_schema = 'public' and c.column_name = 'barber_id' and t.table_type = 'BASE TABLE'`)).rows)
      cols.set(`${r.table_name}.${r.column_name}`, r)
    for (const f of cols.values()) {
      if (f.table_name === "hr_audit_log") continue
      const n = (await client.query(`select count(*)::int n from "${f.table_name}" where "${f.column_name}" = $1`, [p.barberId])).rows[0].n
      if (n) refs.push(`${f.table_name}.${f.column_name}=${n}`)
    }
    const acts = (await client.query("select count(*)::int n from actions where title ilike $1 or description ilike $1", [`%${p.name}%`])).rows[0].n
    if (acts) refs.push(`actions mentioning name=${acts}`)
    if (refs.length) throw new Error(`${p.name} still has recorded data (${refs.join(", ")}) — refusing`)
    await audit({ barberId: p.barberId, entity: "barber", entityId: p.barberId, action: "deleted", summary: `Record deleted: ${p.name} (no payroll, no revenue/RTB data)`, detail: { oldRow: old, why: p.why } })
    await client.query("delete from barbers where id = $1", [p.barberId])
    plan.push(`delete   ${p.name} (#${p.barberId}) — ${p.why}`)
  }

  // Martin 24 Dec: Dan Boam + Scarlett Swann stay (they sublet). Verify only.
  for (const name of ["Dan Boam", "Scarlett Swann"]) {
    const r = (await client.query(
      `select b.id, (select value from person_attribute_history h where h.barber_id = b.id and h.attr = 'employmentType'
         order by effective_from desc, id desc limit 1) as type from barbers b where b.name = $1`, [name])).rows
    if (r.length !== 1) throw new Error(`expected one record for ${name}, found ${r.length}`)
    if (r[0].type !== "sublet") throw new Error(`${name} (#${r[0].id}) current type is ${r[0].type ?? "unset"}, not sublet — refusing`)
    plan.push(`verified ${name} (#${r[0].id}) stays — current type sublet`)
  }

  for (const s of PAYROLL_SUPERSEDE) {
    const { rows } = await client.query("select * from person_attribute_history where id = $1", [s.id])
    if (!rows.length) {
      plan.push(`gone     history #${s.id} (already superseded)`)
      continue
    }
    const old = rows[0]
    if (old.barber_id !== s.barberId || old.attr !== s.attr || ymd(old.effective_from) !== s.from)
      throw new Error(`history #${s.id} no longer matches the plan (barber ${old.barber_id} ${old.attr} ${ymd(old.effective_from)}) — refusing`)
    await client.query("delete from person_attribute_history where id = $1", [s.id])
    plan.push(`replace  history #${s.id} barber ${s.barberId} ${s.attr}=${JSON.stringify(old.value)} from ${s.from} — ${s.why}`)
    await audit({ barberId: s.barberId, entity: "person_attribute_history", entityId: s.id, action: "superseded-by-payroll", summary: `History row ${s.id} replaced: payroll overrides (${s.why})`, detail: { oldRow: old, why: s.why } })
  }

  for (const h of PAYROLL_HISTORY_INSERTS) {
    const barberId = typeof h.who === "number" ? h.who : ids.get(h.who)
    if (barberId == null) throw new Error(`no record for ${h.who}`)
    const exists = await client.query("select id from person_attribute_history where barber_id = $1 and attr = $2 and effective_from = $3", [barberId, h.attr, h.from])
    if (exists.rows.length) {
      plan.push(`exists   history barber ${barberId} ${h.attr} from ${h.from}`)
      continue
    }
    const ins = await client.query(
      `insert into person_attribute_history (barber_id, attr, value, effective_from, date_evidenced, evidence, reason, actor_user_id)
       values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8) returning id`,
      [barberId, h.attr, JSON.stringify(h.value), h.from, h.evidenced, h.evidence, REASON, ACTOR],
    )
    plan.push(`insert   history #${ins.rows[0].id} barber ${barberId} ${h.attr}=${JSON.stringify(h.value)} from ${h.from} evidenced=${h.evidenced}`)
    await audit({ barberId, entity: "person_attribute_history", entityId: ins.rows[0].id, action: "historical-recorded", summary: `${h.attr} from ${h.from} (payroll)`, detail: { value: h.value, evidence: h.evidence } })
  }

  for (const s of PAYROLL_FLAGS) {
    const barberId = s.barberId ?? ids.get(s.personName)
    const entityId = `${s.key}|2026-12-24`
    const forHr = s.hrFlags.length > 0
    const action = forHr ? "payroll-flag" : "payroll-note"
    const seen = await client.query("select id from hr_audit_log where entity = 'payroll-override' and entity_id = $1 and action in ('payroll-flag', 'payroll-note')", [entityId])
    if (seen.rows.length) {
      plan.push(`exists   ${action} ${s.personName}`)
      continue
    }
    plan.push(`${forHr ? "flag    " : "note    "} ${s.personName}: ${[...s.notRepresentable, ...s.hrFlags].length} item(s)`)
    await audit({ barberId: barberId ?? null, entity: "payroll-override", entityId, action, summary: forHr ? `Payroll override flag for HR: ${s.personName}` : `Payroll override note (no HR action): ${s.personName}`, detail: { payroll: payrollSummary(s), unchanged: s.unchanged, oneOffPayments: s.oneOffPayments ?? [], notRepresentable: s.notRepresentable, hrFlags: s.hrFlags } })
  }

  const act = await client.query("select id, checklist from actions where id = $1", [PAYROLL_CHECKLIST_ACTION_ID])
  if (!act.rows.length) throw new Error(`action #${PAYROLL_CHECKLIST_ACTION_ID} not found`)
  const list = Array.isArray(act.rows[0].checklist) ? act.rows[0].checklist : []
  const have = new Set(list.map((i) => i.label))
  const add = PAYROLL_CHECKLIST_ADDITIONS.filter((l) => !have.has(l))
  if (add.length) {
    const next = [...list, ...add.map((label) => ({ done: false, label }))]
    await client.query("update actions set checklist = $2::jsonb, updated_at = now() where id = $1", [PAYROLL_CHECKLIST_ACTION_ID, JSON.stringify(next)])
    plan.push(`checklist #${PAYROLL_CHECKLIST_ACTION_ID} +${add.length} item(s)`)
    await audit({ entity: "action", entityId: PAYROLL_CHECKLIST_ACTION_ID, action: "checklist-extended", summary: `${add.length} payroll-override HR items added to action #${PAYROLL_CHECKLIST_ACTION_ID}`, detail: { added: add } })
  } else plan.push(`checklist #${PAYROLL_CHECKLIST_ACTION_ID} already has all items`)

  console.log(plan.join("\n"))
  if (approval.apply) {
    await client.query("commit")
    console.log(`[${SCRIPT}] COMMITTED`)
  } else {
    await client.query("rollback")
    console.log(`[${SCRIPT}] DRY RUN — rolled back`)
  }
} catch (e) {
  await client.query("rollback")
  console.error(`[${SCRIPT}] FAILED, rolled back:`, e.message)
  process.exitCode = 1
} finally {
  await client.end()
}
