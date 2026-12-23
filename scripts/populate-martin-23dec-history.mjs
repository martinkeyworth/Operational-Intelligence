// Records the historical facts Martin supplied on 23 Dec 2026 onto existing
// person records, append-only. Dry run by default; pass --apply to commit.
//
// Integrity rules (Martin, 23 Dec 2026):
// - historical rows are labelled "HISTORICAL — recorded 23 Dec 2026" with source;
//   created_at is now, effective_from is the stated date, date_evidenced=false
//   because only a month or year was given
// - no confirmations of any kind are created
// - existing rows and barbers columns are never changed; conflicts are written
//   into the evidence text and flagged for HR on action #191
// - nobody's CURRENT value (latest row in force today) may change
//
// Run: set -a; . ./.env.development.local; set +a; node scripts/populate-martin-23dec-history.mjs [--apply]
import pg from "pg"

const APPLY = process.argv.includes("--apply")
const ACTOR_ID = "martin-instruction"
const ACTOR_NAME = "Martin instruction 23 Dec 2026 (historical populate, applied by v0)"
const REASON = "Martin instruction 23 Dec 2026 — historical fact recorded now, not backdated"
const H = "HISTORICAL — recorded 23 Dec 2026."
const STMT = "Source: Martin, 23 Dec 2026 (Martin statement 23 Dec 2026)."
const SLIP = "Martin-supplied payslip screenshot, Aug 2022 (LTZ Barbers Ltd, tax wk 19, paid 12 Aug 2022)"

const ROWS = [
  {
    barberId: 1, person: "Cosmin", attr: "employmentType", value: "employed", effectiveFrom: "2021-04-01",
    evidence: `${H} ${STMT} On LTZ Barbers Ltd payroll from April 2021 (month only; day not evidenced). Corroborated by ${SLIP}: £14.30/h × 42h = £600.60, "Manager – Chesterfield".`,
  },
  {
    barberId: 1, person: "Cosmin", attr: "employmentType", value: null, effectiveFrom: "2022-08-13",
    evidence: `${H} Not evidenced after the last evidenced payslip (paid 12 Aug 2022) — status to Jun 2025 is a gap, nothing assumed. CONFLICT for HR: Martin, 23 Dec 2026 said payroll ended Feb 2022, but the ${SLIP} shows him on payroll in Aug 2022.`,
  },
  {
    barberId: 1, person: "Cosmin", attr: "role", value: "COO", effectiveFrom: "2025-07-01",
    evidence: `${H} ${STMT} COO from July 2025 (month only). CONFLICT for HR: the record's role row from 2026-01-01 says "Manager" (not evidenced) and is left unchanged.`,
  },
  {
    barberId: 3, person: "Ravi", attr: "employmentType", value: "employed", effectiveFrom: "2021-01-01",
    evidence: `${H} ${STMT} Apprentice from 2021 (year only; corrected from 2020). Apprentices are employees, so type = employed on the basis of that statement, not a contract. Corroborated by ${SLIP}: apprentice £4.81/h × 37.5h = £180.38, "Apprentice – Sheffield".`,
  },
  {
    barberId: 3, person: "Ravi", attr: "employmentType", value: null, effectiveFrom: "2022-08-13",
    evidence: `${H} Not evidenced after the last evidenced payslip (paid 12 Aug 2022). Martin says he then moved to self-employed; the move date is a gap.`,
  },
  {
    barberId: 4, person: "Luke", attr: "employmentType", value: "employed", effectiveFrom: "2019-01-01",
    evidence: `${H} ${STMT} Apprentice from 2019 (year only). Apprentices are employees, so type = employed on the basis of that statement, not a contract. No payslip evidence supplied.`,
  },
  {
    barberId: 4, person: "Luke", attr: "employmentType", value: null, effectiveFrom: "2019-01-02",
    evidence: `${H} Only the 2019 apprentice start is stated; the apprenticeship end and the move to self-employed are gaps, so nothing is assumed after the stated start.`,
  },
  {
    barberId: 14, person: "Martin", attr: "employmentType", value: "employed", effectiveFrom: "2017-01-01",
    evidence: `${H} ${STMT} Apprentice or employed from 2017 to date (year only; which of the two not stated). CONFLICT for HR: no payslip on record after 31 Oct 2025 (existing row from 2025-11-01 "not evidenced"), left unchanged.`,
  },
]

const CONFLICTS = [
  "HR (23 Dec populate): Cosmin — Martin said payroll ended Feb 2022, but the Aug 2022 payslip shows him on payroll. Confirm the payroll end date.",
  "HR (23 Dec populate): Cosmin — record start 2026-01-01 and role Manager vs on payroll from Apr 2021 and COO from Jul 2025. Confirm the start date and current role.",
  "HR (23 Dec populate): Luke — record start 2026-01-01 vs apprentice from 2019. Confirm apprenticeship start/end and move to self-employed.",
  "HR (23 Dec populate): Ravi — record created 2026-06-06 vs apprentice from 2021. Confirm apprenticeship end and move to self-employed.",
  "HR (23 Dec populate): Martin — listed as employed 2017 to date, but no payslip after 31 Oct 2025. Confirm current status.",
  "HR (23 Dec populate): Jake — apprentice start 26 Oct 2026 vs paid days from 20 Oct 2026. Confirm which date is right.",
]

const CURRENT_SQL = `select barber_id, attr, value from (
  select barber_id, attr, value, row_number() over (partition by barber_id, attr order by effective_from desc, id desc) rn
  from person_attribute_history where effective_from <= current_date) x where rn = 1 and value is not null and value <> 'null'::jsonb
  order by barber_id, attr`
// A null latest row and no row resolve identically (employmentStatus falls back to the profit split),
// so only non-null current values are compared.

const FINGERPRINT_SQL = `select
  (select count(*) from email_log) email_log,
  (select count(*) from payslip_confirmations) payslip_confs,
  (select count(*) from pay_week_confirmations) pay_week_confs,
  (select count(*) from confirmation_attestations) attestations,
  (select count(*) from person_lifecycle_events) lifecycle,
  (select md5(string_agg(b::text, '|' order by id)) from barbers b) barbers_md5`

const c = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED })
await c.connect()
try {
  await c.query("begin")
  const current0 = JSON.stringify((await c.query(CURRENT_SQL)).rows)
  const fp0 = (await c.query(FINGERPRINT_SQL)).rows[0]
  const pah0 = Number((await c.query("select count(*) from person_attribute_history")).rows[0].count)
  console.log("before:", { pah: pah0, ...fp0 })

  const inserted = []
  for (const r of ROWS) {
    const existing = (
      await c.query("select id, value from person_attribute_history where barber_id=$1 and attr=$2 and effective_from=$3", [r.barberId, r.attr, r.effectiveFrom])
    ).rows[0]
    if (existing) {
      if (JSON.stringify(existing.value) !== JSON.stringify(r.value)) throw new Error(`Different row already at ${r.person} ${r.attr} ${r.effectiveFrom} (id ${existing.id}) — not overwriting`)
      console.log(`skip (already recorded): ${r.person} ${r.attr} ${r.effectiveFrom} id ${existing.id}`)
      continue
    }
    const { rows } = await c.query(
      `insert into person_attribute_history (barber_id, attr, value, effective_from, date_evidenced, evidence, reason, actor_user_id)
       values ($1, $2, $3::jsonb, $4, false, $5, $6, $7) returning id`,
      [r.barberId, r.attr, JSON.stringify(r.value), r.effectiveFrom, r.evidence, REASON, ACTOR_ID],
    )
    const id = rows[0].id
    const audit = await c.query(
      `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
       values ($1, 'person-attribute', $2, 'historical-recorded', $3, $4::jsonb, null, $5) returning id`,
      [
        r.barberId,
        String(id),
        `Historical ${r.attr} recorded for ${r.person}: ${r.value ?? "not evidenced"} from ${r.effectiveFrom} (Martin, 23 Dec 2026; recorded now, not backdated)`,
        JSON.stringify({ historyId: id, attr: r.attr, value: r.value, effectiveFrom: r.effectiveFrom, dateEvidenced: false, evidence: r.evidence, historical: true, recordedOn: "2026-12-23", source: "Martin, 23 Dec 2026" }),
        ACTOR_NAME,
      ],
    )
    inserted.push({ person: r.person, attr: r.attr, value: r.value, from: r.effectiveFrom, historyId: id, auditId: audit.rows[0].id })
  }

  const action = (await c.query("select id, status, checklist from actions where id=191 for update")).rows[0]
  if (!action) throw new Error("Action #191 not found")
  const checklist = Array.isArray(action.checklist) ? action.checklist : []
  const toAdd = CONFLICTS.filter((label) => !checklist.some((i) => i.label === label))
  if (toAdd.length) {
    await c.query("update actions set checklist=$1::jsonb where id=191", [JSON.stringify([...checklist, ...toAdd.map((label) => ({ done: false, label }))])])
    const a = await c.query(
      `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
       values (null, 'action', '191', 'conflicts-flagged', $1, $2::jsonb, null, $3) returning id`,
      [`${toAdd.length} record conflicts from the 23 Dec historical populate flagged for HR on action #191`, JSON.stringify({ added: toAdd }), ACTOR_NAME],
    )
    console.log(`flagged ${toAdd.length} conflicts on #191, audit ${a.rows[0].id}`)
  } else console.log("conflicts already flagged on #191")

  const current1 = JSON.stringify((await c.query(CURRENT_SQL)).rows)
  const fp1 = (await c.query(FINGERPRINT_SQL)).rows[0]
  if (current0 !== current1) throw new Error("A CURRENT value changed — aborting")
  if (JSON.stringify(fp0) !== JSON.stringify(fp1)) throw new Error("Fingerprint changed — aborting")
  console.log("inserted:", inserted)
  console.log("after:", { pah: pah0 + inserted.length, ...fp1 }, "current values unchanged")

  await c.query(APPLY ? "commit" : "rollback")
  console.log(APPLY ? "COMMITTED" : "DRY RUN — rolled back")
} catch (e) {
  await c.query("rollback")
  console.error("ABORTED:", e.message)
  process.exitCode = 1
} finally {
  await c.end()
}
