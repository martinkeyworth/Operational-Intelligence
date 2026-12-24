// Jake Wright (barber 17): TaxAssist revised payroll Weeks 30–38, 24 Dec 2026.
//
//   node scripts/apply-jake-taxassist-payroll-24dec.mjs --pdf-dir=/path/to/pdfs            # dry run (rolled back)
//   node scripts/apply-jake-taxassist-payroll-24dec.mjs --pdf-dir=... --apply \
//     --hr-approval="Martin instruction 24 Dec 2026" --approved-by=martin@lessthanzerobarbers.com
//
// 1. Records the w/e 14 Nov sickness day (Sat 14 Nov) reported by Luke Dilly (HR)
//    and marks that day sickness on the confirmed hours sheet (holiday kept in audit).
// 2. Locks the nine wage weeks to the payroll figures (16h @ £8.00 = £128.00); the
//    figures they replace are kept in calculated_* and in the audit trail.
// 3. Files the nine TaxAssist payslip PDFs as originals on Jake's record.
// Cash payments and hours worked are not changed. Sends no email. Idempotent.

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { auditRecord, parseFlag, requireHrApproval, requireMergedOnMain } from "./lib/script-gate.mjs"

const SCRIPT = "apply-jake-taxassist-payroll-24dec"
const require = createRequire(path.join(process.cwd(), "package.json"))
const pg = require("pg")

const BARBER = 17
const PAYROLL_SOURCE =
  "TaxAssist revised payroll 24 Dec 2026 — Martin instruction 24 Dec 2026: amend the app to reflect the payroll"
const SICK_SOURCE = "Luke Dilly (HR), 24 Dec 2026 — sickness not entered on the app at the time"
const LUKE_USER_ID = "o1HqPKyjEO0BV2ZuUPk3CT732wo165JN"
const SICK_DATE = "2026-11-14"
const SICK_HOURS_ID = 1

// Week 30 = w/e 24 Oct 2026, paid 30 Oct 2026; each week +7 days. Figures read from the PDFs.
const WAGE_RECORD_BY_WEEK = {
  "2026-10-24": 7, "2026-10-31": 8, "2026-11-07": 9, "2026-11-14": 1, "2026-11-21": 2,
  "2026-11-28": 3, "2026-12-05": 4, "2026-12-12": 5, "2026-12-19": 16,
}
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const WEEKS = Array.from({ length: 9 }, (_, i) => {
  const taxWeek = 30 + i
  const weekEnding = addDays("2026-10-24", 7 * i)
  return {
    taxWeek,
    weekEnding,
    periodStart: addDays(weekEnding, -6),
    payDate: addDays("2026-10-30", 7 * i),
    file: `LTZ Barbers Ltd - Employee Payslip for Week ${taxWeek} for J Wright.pdf`,
    hours: 16,
    rate: 8,
    gross: 128,
    net: 128,
    grossYtd: 128 * (i + 1),
  }
})

const APPLY = process.argv.includes("--apply")
const pdfDir = parseFlag(process.argv, "pdf-dir")
if (!pdfDir) {
  console.error("usage: --pdf-dir=<folder with the nine Week 30–38 PDFs> [--apply --hr-approval=… --approved-by=…]")
  process.exit(2)
}
if (APPLY) requireMergedOnMain(`scripts/${SCRIPT}.mjs`)
for (const w of WEEKS) {
  const p = path.join(pdfDir, w.file)
  if (!fs.existsSync(p)) {
    console.error(`missing PDF: ${p}`)
    process.exit(2)
  }
  w.pdf = fs.readFileSync(p)
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED })
await client.connect()
const approval = await requireHrApproval(client, process.argv, SCRIPT)
const audit = (row) => (approval.apply ? auditRecord(client, approval, { barberId: BARBER, ...row }) : Promise.resolve())
const log = []
const r2 = (n) => Math.round(n * 100) / 100

try {
  await client.query("begin")
  const hasLock = await client.query(
    `select 1 from information_schema.columns where table_name='apprentice_wage_records' and column_name='payroll_locked_at'`,
  )
  if (!hasLock.rowCount) {
    if (APPLY) throw new Error("payroll-lock migration not applied — run scripts/apply-migration.mjs scripts/payroll-lock.sql --apply first")
    await client.query(fs.readFileSync("scripts/payroll-lock.sql", "utf8"))
    log.push("(dry run: payroll-lock migration executed inside this rolled-back transaction)")
  }

  // 1a. Sickness day.
  const existingSick = await client.query(
    `select id from leave_requests where barber_id=$1 and kind='sickness' and start_date=$2 and end_date=$2`,
    [BARBER, SICK_DATE],
  )
  if (existingSick.rowCount) log.push(`sickness ${SICK_DATE}: exists (leave ${existingSick.rows[0].id})`)
  else {
    const lr = await client.query(
      `insert into leave_requests (barber_id, kind, start_date, end_date, days, status, reason, leave_year, requested_by_user_id)
       values ($1,'sickness',$2,$2,1,'Recorded',$3,2026,$4) returning id`,
      [BARBER, SICK_DATE, SICK_SOURCE, LUKE_USER_ID],
    )
    const leaveId = lr.rows[0].id
    const sa = await client.query(
      `insert into sickness_absences (leave_request_id, barber_id, evidence, confirmed_at, confirmed_by_user_id, confirmed_by_name)
       values ($1,$2,'none',now(),$3,'Luke Dilly') returning id`,
      [leaveId, BARBER, LUKE_USER_ID],
    )
    await audit({
      entity: "sickness",
      entityId: leaveId,
      action: "recorded",
      summary: `Sickness ${SICK_DATE} recorded after the event — ${SICK_SOURCE}`,
      detail: { start: SICK_DATE, end: SICK_DATE, evidence: "none", sicknessAbsenceId: sa.rows[0].id, source: SICK_SOURCE },
    })
    log.push(`sickness ${SICK_DATE}: CREATE leave ${leaveId}, sickness_absence ${sa.rows[0].id}`)
  }

  // 1b. Hours sheet day kind holiday → sickness (hours worked unchanged).
  const hs = await client.query(`select days from apprentice_weekly_hours where id=$1 and barber_id=$2`, [SICK_HOURS_ID, BARBER])
  const days = hs.rows[0].days
  const day = days.find((d) => d.date === SICK_DATE)
  if (day.kind === "sickness") log.push(`hours ${SICK_HOURS_ID} ${SICK_DATE}: already sickness`)
  else {
    const before = { ...day }
    day.kind = "sickness"
    day.note = SICK_SOURCE
    await client.query(`update apprentice_weekly_hours set days=$1::jsonb where id=$2`, [JSON.stringify(days), SICK_HOURS_ID])
    await audit({
      entity: "weekly-hours",
      entityId: SICK_HOURS_ID,
      action: "value-changed",
      summary: `${SICK_DATE} changed holiday → sickness (superseded: holiday). Hours worked unchanged.`,
      detail: { date: SICK_DATE, superseded: before, now: { ...day }, source: SICK_SOURCE },
    })
    log.push(`hours ${SICK_HOURS_ID} ${SICK_DATE}: ${before.kind} → sickness`)
  }

  // 2 + 3. Payslips, then lock each wage week to its payslip.
  for (const w of WEEKS) {
    let slip = await client.query(
      `select id from apprentice_payslips where barber_id=$1 and tax_year='2026-27' and tax_week=$2 and deleted_at is null`,
      [BARBER, w.taxWeek],
    )
    let slipId
    const pdfSha = crypto.createHash("sha256").update(w.pdf).digest("hex")
    if (slip.rowCount) {
      slipId = slip.rows[0].id
      log.push(`payslip wk${w.taxWeek}: exists (${slipId})`)
    } else {
      const ins = await client.query(
        `insert into apprentice_payslips
          (barber_id, pay_date, period_start, period_end, hours_paid, basic_hours, rate, gross_pay, ssp_paid, tax, employee_ni,
           pension, total_deductions, net_pay, tax_code, tax_year, tax_week, ssp_ytd, pension_ytd, note, pdf_name, pdf_size, pdf,
           source, source_filename, created_by_name)
         values ($1,$2,$3,$4,$5,$5,$6,$7,0,0,0,0,0,$8,'1257L','2026-27',$9,0,0,$10,$11,$12,$13,'taxassist',$11,$14)
         returning id`,
        [BARBER, w.payDate, w.periodStart, w.weekEnding, w.hours, w.rate, w.gross, w.net, w.taxWeek,
         `TaxAssist original. ${PAYROLL_SOURCE}. Gross YTD £${w.grossYtd.toFixed(2)}.`, w.file, w.pdf.length, w.pdf,
         `script:${SCRIPT}`],
      )
      slipId = ins.rows[0].id
      await audit({
        entity: "payslip",
        entityId: slipId,
        action: "filed",
        summary: `TaxAssist payslip Week ${w.taxWeek} (w/e ${w.weekEnding}) filed: 16h @ £8.00 = £128.00, net £128.00`,
        detail: { taxWeek: w.taxWeek, payDate: w.payDate, weekEnding: w.weekEnding, gross: 128, net: 128, grossYtd: w.grossYtd, pdfSha256: pdfSha, source: PAYROLL_SOURCE },
      })
      log.push(`payslip wk${w.taxWeek}: CREATE ${slipId}`)
    }

    const recId = WAGE_RECORD_BY_WEEK[w.weekEnding]
    const rec = (await client.query(`select * from apprentice_wage_records where id=$1 and barber_id=$2`, [recId, BARBER])).rows[0]
    if (rec.payroll_locked_at) {
      log.push(`wage ${recId} w/e ${w.weekEnding}: already locked`)
      continue
    }
    const keptKinds = w.weekEnding === SICK_DATE ? ["worked"] : ["worked", "holiday"]
    const kept = (rec.lines ?? []).filter((l) => keptKinds.includes(l.kind))
    const keptPay = r2(kept.reduce((s, l) => s + (l.amount ?? 0), 0))
    const keptMins = kept.reduce((s, l) => s + l.paidMins, 0)
    const diff = r2(w.gross - keptPay)
    const lines = Math.abs(diff) < 0.005
      ? kept
      : [...kept, {
          date: w.weekEnding, kind: "payroll", note: `Payroll adjustment to TaxAssist payslip Week ${w.taxWeek} (16h @ £8.00)`,
          paidMins: w.hours * 60 - keptMins, hourlyRate: w.rate, amount: diff, band: null, minimumRate: null, below: false,
        }]
    await client.query(
      `update apprentice_wage_records set
         calculated_paid_mins=paid_mins, calculated_gross_pay=gross_pay, calculated_lines=lines,
         paid_mins=$2, gross_pay=$3, lines=$4::jsonb,
         payroll_locked_at=now(), payroll_source=$5, payroll_payslip_id=$6
       where id=$1`,
      [recId, w.hours * 60, w.gross.toFixed(2), JSON.stringify(lines), PAYROLL_SOURCE, slipId],
    )
    await audit({
      entity: "wage_record",
      entityId: recId,
      action: "payroll-locked",
      summary: `w/e ${w.weekEnding} locked to TaxAssist Week ${w.taxWeek}: £${Number(rec.gross_pay).toFixed(2)} (${rec.paid_mins / 60}h) superseded by £128.00 (16h)`,
      detail: {
        weekEnding: w.weekEnding,
        superseded: { paidMins: rec.paid_mins, grossPay: rec.gross_pay, lines: rec.lines, issues: rec.issues, belowMinimum: rec.below_minimum },
        now: { paidMins: w.hours * 60, grossPay: "128.00", lines },
        payslipId: slipId,
        source: PAYROLL_SOURCE,
      },
    })
    log.push(`wage ${recId} w/e ${w.weekEnding}: LOCK £${rec.gross_pay} → £128.00${diff ? ` (payroll line £${diff.toFixed(2)})` : ""}`)
  }

  await client.query(APPLY ? "commit" : "rollback")
  console.log(log.join("\n"))
  console.log(APPLY ? `COMMITTED ${SCRIPT} at ${new Date().toISOString()}` : `DRY RUN ${SCRIPT}: rolled back`)
} catch (e) {
  await client.query("rollback").catch(() => {})
  console.error(`FAILED ${SCRIPT}:`, e.message)
  process.exitCode = 1
} finally {
  await client.end()
}
