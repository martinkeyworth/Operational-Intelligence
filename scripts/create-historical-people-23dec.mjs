// Creates the five historical personnel records Martin listed on 23 Dec 2026
// at LTZ Soresby (Chesterfield). Dry run by default; pass --apply to commit.
//
// Status: INACTIVE, no login (user_id null), no manager, no pay rates, no rota.
// That is the Finlay Wattam pattern (stage-6 seed): inactive + no user_id means
// the record cannot be claimed by a new login, is not on live rotas, and the
// compliance/reminder loaders (active apprentices, or leavers with a recent
// leaving_date) do not pick it up.
//
// Only Martin's stated facts are written. Every unknown stays a gap:
// no DOB, no start/leaving date columns, no pay figures, no confirmations.
// History rows are effective-dated bounds with date_evidenced=false.
//
// Run: set -a; . ./.env.development.local; set +a; node scripts/create-historical-people-23dec.mjs [--apply]
import pg from "pg"

const APPLY = process.argv.includes("--apply")
const ACTOR_ID = "martin-instruction"
const ACTOR_NAME = "Martin instruction 23 Dec 2026 (historical records, applied by v0)"
const REASON = "Martin instruction 23 Dec 2026 — historical fact recorded now, not backdated"
const H = "HISTORICAL — recorded 23 Dec 2026."
const STMT = "Source: Martin, 23 Dec 2026 (Martin statement 23 Dec 2026)."
const SLIP = "Martin-supplied payslip screenshot, Aug 2022 (LTZ Barbers Ltd, tax wk 19, 10–16 Aug 2022, paid 12 Aug 2022)"
const SITE = "LTZ Soresby"

const PEOPLE = [
  {
    name: "Connor Breen", role: "Apprentice", isApprentice: true,
    gaps: ["date of birth", "start date", "end date", "payslips other than Aug 2022 wk 19"],
    history: [
      { value: "employed", from: "2022-08-10", evidence: `${H} Source: ${SLIP}. Apprentice on payroll that week at £4.81/h × 37.5h = £180.38 (payslip showed £4.30 in error; corrected to Ravi's £4.81 — Martin, 23 Dec 2026). Apprentices are employees, so type = employed. Start date is a gap: this is the earliest evidenced date, not his start.` },
      { value: null, from: "2022-08-17", evidence: `${H} Not evidenced after the Aug 2022 wk 19 payslip. End date is a gap; nothing assumed.` },
    ],
  },
  {
    name: "Daniel Somerset", role: "Senior Barber", isApprentice: false,
    gaps: ["date of birth", "exact start day (April 2021 stated)", "exact leaving date (2024 stated)", "pay figures"],
    history: [
      { value: "employed", from: "2021-04-01", evidence: `${H} ${STMT} Senior barber / manager on LTZ Barbers Ltd payroll from April 2021 (month only; day not evidenced). Type from Martin's statement, not a contract.` },
      { value: null, from: "2025-01-01", evidence: `${H} ${STMT} Left the business (alumni) in 2024 (year only). Exact leaving date is a gap; this row only marks that employment had ended by the end of 2024.` },
    ],
  },
  {
    name: "Tom Wood", role: "Apprentice", isApprentice: true,
    gaps: ["surname spelling (earlier statement: \"Woods\")", "date of birth", "start date", "end date", "pay figures"],
    history: [],
  },
  {
    name: "Brodie Best", role: "Not stated", isApprentice: false,
    gaps: ["apprentice or employed (not stated)", "date of birth", "exact start and end dates (2017–2018 stated)", "pay figures"],
    history: [
      { value: "employed", from: "2017-01-01", evidence: `${H} ${STMT} On Martin's apprentice/employed list, 2017 to 2018 (years only). Either kind is an employee, so type = employed on that statement. Exact dates are gaps.` },
      { value: null, from: "2019-01-01", evidence: `${H} ${STMT} Listed as 2017 to 2018; this row only marks that employment had ended by the end of 2018. Exact date is a gap.` },
    ],
  },
  {
    name: "Archie", role: "Not stated", isApprentice: false,
    gaps: ["surname (not recorded)", "apprentice or employed (not stated)", "date of birth", "all dates", "pay figures"],
    history: [],
  },
]

const c = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED })
await c.connect()
const fp = async () => {
  const r = await c.query(`select
    (select count(*) from barbers) barbers, (select count(*) from barbers where active) active,
    (select count(*) from apprentice_payslips) payslips, (select count(*) from email_log) emails,
    (select count(*) from pay_week_confirmations) pwc, (select count(*) from payslip_confirmations) psc,
    (select max(id) from hr_audit_log) audit, (select count(*) from person_attribute_history) hist`)
  return r.rows[0]
}
try {
  const before = await fp()
  console.log("before", before)
  await c.query("begin")
  const [site] = (await c.query(`select id from sites where name = $1`, [SITE])).rows
  if (!site) throw new Error(`site ${SITE} not found`)
  const created = []
  for (const p of PEOPLE) {
    const exists = (await c.query(`select id, name from barbers where lower(trim(name)) = lower($1)`, [p.name])).rows
    if (exists.length) {
      console.log(`skip ${p.name}: already exists as #${exists[0].id}`)
      continue
    }
    const { rows: [b] } = await c.query(
      `insert into barbers (name, site_id, role, active, is_apprentice, user_id, manager_user_id)
       values ($1, $2, $3, false, $4, null, null) returning id`,
      [p.name, site.id, p.role, p.isApprentice],
    )
    await c.query(
      `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
       values ($1, 'person', $2, 'created', $3, $4, $5, $6)`,
      [b.id, String(b.id), `Historical personnel record created (inactive, no login) at ${SITE} — Martin, 23 Dec 2026`,
       JSON.stringify({ source: "Martin, 23 Dec 2026", status: "inactive, no login, no manager", site: SITE, role: p.role, isApprentice: p.isApprentice, gaps: p.gaps }),
       ACTOR_ID, ACTOR_NAME],
    )
    const hist = []
    for (const h of p.history) {
      const { rows: [r] } = await c.query(
        `insert into person_attribute_history (barber_id, attr, value, effective_from, date_evidenced, evidence, reason, actor_user_id)
         values ($1, 'employmentType', $2::jsonb, $3, false, $4, $5, $6) returning id`,
        [b.id, JSON.stringify(h.value), h.from, h.evidence, REASON, ACTOR_ID],
      )
      await c.query(
        `insert into hr_audit_log (barber_id, entity, entity_id, action, summary, detail, actor_user_id, actor_name)
         values ($1, 'person_attribute_history', $2, 'history-recorded', $3, $4, $5, $6)`,
        [b.id, String(r.id), `HISTORICAL employmentType ${h.value ?? "not evidenced"} from ${h.from} (date not evidenced) — Martin, 23 Dec 2026`,
         JSON.stringify({ attr: "employmentType", value: h.value, effectiveFrom: h.from, dateEvidenced: false, evidence: h.evidence }), ACTOR_ID, ACTOR_NAME],
      )
      hist.push(r.id)
    }
    created.push({ name: p.name, id: b.id, history: hist, gaps: p.gaps })
  }
  console.log("created", JSON.stringify(created, null, 1))
  const mid = await fp()
  if (Number(mid.active) !== Number(before.active)) throw new Error("active count changed — abort")
  if (mid.emails !== before.emails || mid.pwc !== before.pwc || mid.psc !== before.psc) throw new Error("confirmations/emails changed — abort")
  if (APPLY) {
    await c.query("commit")
    console.log("COMMITTED", await fp())
  } else {
    await c.query("rollback")
    console.log("DRY RUN — rolled back", mid)
  }
} catch (e) {
  await c.query("rollback").catch(() => {})
  console.error(e)
  process.exitCode = 1
} finally {
  await c.end()
}
