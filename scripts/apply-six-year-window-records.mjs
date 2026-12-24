// Production records for the six-year compliance window (PR #79), from
// Martin's statements of 23 Dec 2026. Dry run by default.
//
// - Luke (4): DOB 7 Aug 2003; apprentice/employed 29 Oct 2019 – 3 Jun 2022,
//   self-employed from 4 Jun 2022, start rate £3.90/h ('LTZ email 31 Oct 2019').
//   Replaces history rows 116/117 (2019-01-01 / 2019-01-02), old rows kept in the audit.
// - Cosmin (1): employed Apr 2021 – 25 Oct 2022, self-employed from 26 Oct 2022
//   (COO from Jul 2025 already recorded). Replaces row 112 (null from 2022-08-13).
// - Brodie Best (30): apprentice barber 16 Sep 2017 – 4 Mar 2018. Replaces rows 129/130.
// - Archie (31): surname Barnes, left 11 Jan 2023. No employment type, no
//   self-employment dates.
// - New inactive records (Soresby, no login): Rowan Stancer (exact start 26 Apr 2021),
//   Adam Guest, Morgan Herring (role TBC), James Collins (left 30 Dec 2021),
//   David Adrian (Senior barber, Sheffield), James Ingram (left 19 Jun 2022).
//
// No confirmations, pay-rate rows or logins are created. Idempotent: records are
// matched by name and history rows by (barber, attr, effective_from).
//
// Run: set -a; . ./.env.development.local; set +a
//      node scripts/apply-six-year-window-records.mjs                      (dry run)
//      node scripts/apply-six-year-window-records.mjs --apply --hr-approval="Martin instruction 23 Dec 2026 (PR #79)" --approved-by=martin@lessthanzerobarbers.com
import pg from "pg"
import { requireHrApproval, auditRecord, requireMergedOnMain } from "./lib/script-gate.mjs"

const SCRIPT = "apply-six-year-window-records"
const ACTOR = "martin-instruction"
const REASON = "Martin instruction 23 Dec 2026 — historical fact recorded now, not backdated"
const H = "HISTORICAL — recorded 23 Dec 2026."
const STMT = "Source: Martin statement 23 Dec 2026."
const SORESBY = 1

const NEW_PEOPLE = [
  { name: "Rowan Stancer", role: "Apprentice", leaving: null, note: "Apprentice, Soresby/Chesterfield. Exact start 26 Apr 2021. Payslip wk 8 paid 28 May 2021 £4.30 × 37.50h = £161.25; YTD £806.25 = previous employer earnings via P45 after transfer (Martin, 23 Dec 2026)." },
  // Adam Guest removed: deleted by apply-payroll-overrides-2026-12-24.mjs (Martin, 24 Dec 2026 — no payroll, no revenue/RTB data). Never re-create.
  { name: "Morgan Herring", role: "To be confirmed", leaving: null, note: "Role to be confirmed; dates not stated." },
  { name: "James Collins", role: "Not stated", leaving: "2021-12-30", note: "Left 30 Dec 2021; start and role not stated." },
  { name: "David Adrian", role: "Senior Barber", leaving: null, note: "Senior barber, Sheffield; dates not stated." },
  { name: "James Ingram", role: "Not stated", leaving: "2022-06-19", note: "Left 19 Jun 2022; start and role not stated." },
]

const REPLACE = [
  { barberId: 4, ids: [116, 117] },
  { barberId: 1, ids: [112] },
  { barberId: 30, ids: [129, 130] },
]

// barberId may be a name for records this script creates.
const HISTORY = [
  { who: 4, attr: "employmentType", value: "employed", from: "2019-10-29", evidenced: true, evidence: `${H} Apprentice Barber from 29 Oct 2019, start rate £3.90/h (Apr 2019 apprentice NMW). Source: LTZ email 31 Oct 2019 (ltzbarbers@aol.com sent mailbox). Apprenticeship/employment ended 3 Jun 2022 (${STMT})` },
  { who: 4, attr: "role", value: "Apprentice Barber", from: "2019-10-29", evidenced: true, evidence: `${H} Job title Apprentice Barber. Source: LTZ email 31 Oct 2019.` },
  { who: 4, attr: "payBasis", value: { kind: "hourly", rate: 3.9 }, from: "2019-10-29", evidenced: true, evidence: `${H} Start rate £3.90/h. Source: LTZ email 31 Oct 2019.` },
  { who: 4, attr: "employmentType", value: "self-employed", from: "2022-06-04", evidenced: true, evidence: `${H} Self-employed from 4 Jun 2022. ${STMT}` },
  { who: 1, attr: "employmentType", value: "self-employed", from: "2022-10-26", evidenced: true, evidence: `${H} Employed Apr 2021 – 25 Oct 2022, self-employed from 26 Oct 2022. ${STMT} Resolves the earlier payroll-end conflict (Feb 2022 vs Aug 2022 payslip).` },
  { who: 30, attr: "employmentType", value: "employed", from: "2017-09-16", evidenced: true, evidence: `${H} Apprentice barber 16 Sep 2017 – 4 Mar 2018 (apprentices are employees). ${STMT} Outside the six-year compliance window.` },
  { who: 30, attr: "role", value: "Apprentice", from: "2017-09-16", evidenced: true, evidence: `${H} Apprentice barber. ${STMT}` },
  { who: 30, attr: "employmentType", value: null, from: "2018-03-05", evidenced: true, evidence: `${H} Left 4 Mar 2018. ${STMT}` },
  { who: "Rowan Stancer", attr: "employmentType", value: "employed", from: "2021-04-26", evidenced: true, evidence: `${H} Apprentice from 26 Apr 2021 (exact start, Martin 23 Dec 2026). First payslip 28 May 2021, paid a week in arrears.` },
  { who: "Rowan Stancer", attr: "role", value: "Apprentice", from: "2021-04-26", evidenced: true, evidence: `${H} Apprentice – Chesterfield (payslip 28 May 2021).` },
  { who: "James Collins", attr: "employmentType", value: null, from: "2021-12-31", evidenced: true, evidence: `${H} Left 30 Dec 2021. ${STMT}` },
  { who: "James Ingram", attr: "employmentType", value: null, from: "2022-06-20", evidenced: true, evidence: `${H} Left 19 Jun 2022. ${STMT}` },
  { who: 31, attr: "employmentType", value: null, from: "2023-01-12", evidenced: true, evidence: `${H} Archie Barnes left 11 Jan 2023. Start date and employment type unknown. ${STMT}` },
]

if (process.argv.includes("--apply")) requireMergedOnMain("scripts/apply-six-year-window-records.mjs")

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL })
await client.connect()
const approval = await requireHrApproval(client, process.argv, SCRIPT)
const plan = []
try {
  await client.query("begin")

  const ids = new Map()
  for (const p of NEW_PEOPLE) {
    const { rows } = await client.query("select id from barbers where lower(name) = lower($1)", [p.name])
    if (rows.length > 1) throw new Error(`more than one record named ${p.name}`)
    if (rows.length) {
      ids.set(p.name, rows[0].id)
      plan.push(`exists   ${p.name} (#${rows[0].id})`)
      continue
    }
    const ins = await client.query(
      `insert into barbers (name, site_id, role, active, is_apprentice, leaving_date) values ($1, $2, $3, false, false, $4) returning id`,
      [p.name, SORESBY, p.role, p.leaving],
    )
    ids.set(p.name, ins.rows[0].id)
    plan.push(`create   ${p.name} (#${ins.rows[0].id}) role=${p.role} left=${p.leaving ?? "-"}`)
    if (approval.apply)
      await auditRecord(client, approval, { barberId: ins.rows[0].id, entity: "barber", entityId: ins.rows[0].id, action: "created-historical", summary: `Historical record created: ${p.name}`, detail: { note: p.note, inactive: true, login: false } })
  }

  const luke = (await client.query("select date_of_birth from barbers where id = 4")).rows[0]
  if (!luke.date_of_birth) {
    await client.query("update barbers set date_of_birth = '2003-08-07' where id = 4")
    plan.push("update   Luke (#4) date_of_birth null → 2003-08-07")
    if (approval.apply)
      await auditRecord(client, approval, { barberId: 4, entity: "barber", entityId: 4, action: "value-changed", summary: "Luke date of birth set to 7 Aug 2003", detail: { field: "date_of_birth", from: null, to: "2003-08-07", source: "Martin statement 23 Dec 2026" } })
  } else plan.push(`skip     Luke DOB already ${luke.date_of_birth.toISOString?.().slice(0, 10) ?? luke.date_of_birth}`)

  const archie = (await client.query("select name, leaving_date from barbers where id = 31")).rows[0]
  if (archie.name !== "Archie Barnes" || !archie.leaving_date) {
    await client.query("update barbers set name = 'Archie Barnes', leaving_date = '2023-01-11' where id = 31")
    plan.push(`update   #31 name '${archie.name}' → 'Archie Barnes', leaving_date → 2023-01-11`)
    if (approval.apply)
      await auditRecord(client, approval, { barberId: 31, entity: "barber", entityId: 31, action: "value-changed", summary: "Archie surname Barnes, left 11 Jan 2023", detail: { from: archie, to: { name: "Archie Barnes", leaving_date: "2023-01-11" }, source: "Martin statement 23 Dec 2026" } })
  } else plan.push("skip     Archie Barnes already set")

  for (const r of REPLACE) {
    const { rows } = await client.query("select * from person_attribute_history where id = any($1) and barber_id = $2", [r.ids, r.barberId])
    for (const old of rows) {
      await client.query("delete from person_attribute_history where id = $1", [old.id])
      plan.push(`replace  history #${old.id} (barber ${r.barberId} ${old.attr}=${JSON.stringify(old.value)} from ${old.effective_from.toISOString().slice(0, 10)})`)
      if (approval.apply)
        await auditRecord(client, approval, { barberId: r.barberId, entity: "person_attribute_history", entityId: old.id, action: "superseded-by-correction", summary: `History row ${old.id} replaced by Martin's 23 Dec correction`, detail: { oldRow: old } })
    }
  }

  for (const h of HISTORY) {
    const barberId = typeof h.who === "number" ? h.who : ids.get(h.who)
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
    plan.push(`insert   history #${ins.rows[0].id} barber ${barberId} ${h.attr}=${JSON.stringify(h.value)} from ${h.from}`)
    if (approval.apply)
      await auditRecord(client, approval, { barberId, entity: "person_attribute_history", entityId: ins.rows[0].id, action: "historical-recorded", summary: `${h.attr} from ${h.from}`, detail: { value: h.value, evidence: h.evidence } })
  }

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
