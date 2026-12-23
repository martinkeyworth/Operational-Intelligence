import { test } from "node:test"
import assert from "node:assert/strict"
import {
  decideStandingConfirm,
  evaluateNmwWeek,
  nmwBasis,
  retentionViolations,
  standingState,
  tableOn,
  termsFingerprint,
  weekFromWageLines,
  payslipReducingDeductions,
  isNmwException,
  type TermsInput,
} from "../lib/nmw/nmw-shared"
import { RETENTION_POLICIES } from "../lib/retention-shared"

const jake = { dateOfBirth: "2007-08-23", isApprentice: true, apprenticeStartDate: "2026-10-26" }

test("rate tables: correct table by date incl. pre-loaded April 2027", () => {
  assert.equal(tableOn("2026-03-31")?.rates["21plus"], 12.21)
  assert.equal(tableOn("2026-04-01")?.rates["21plus"], 12.71)
  assert.equal(tableOn("2026-04-01")?.rates.apprentice, 8.0)
  assert.equal(tableOn("2027-04-01")?.rates["18to20"], 11.27)
  assert.equal(tableOn("2027-04-01")?.rates.apprentice, 8.31)
  assert.equal(tableOn("2025-01-01")?.rates.apprentice, 6.4)
  assert.equal(tableOn("2024-01-01")?.label, "April 2023")
  assert.equal(tableOn("2020-03-31"), null)
})

test("historical: each week checked against the rate in force at that time", () => {
  assert.equal(tableOn("2020-06-06")?.rates.apprentice, 4.15)
  assert.equal(tableOn("2021-03-31")?.label, "April 2020")
  assert.equal(tableOn("2021-04-01")?.rates.apprentice, 4.3)
  assert.equal(tableOn("2022-04-01")?.rates["21plus"], 9.5)
  assert.equal(tableOn("2023-04-01")?.rates["18to20"], 7.49)
  assert.equal(tableOn("2024-03-31")?.rates["21plus"], 10.42)
  assert.equal(tableOn("2024-04-01")?.rates["21plus"], 11.44)
})

test("historical: top age 25 (2020), 23 (2021-23), 21 (2024+)", () => {
  const p = { dateOfBirth: "1998-01-01", isApprentice: false, apprenticeStartDate: null }
  const b2020 = nmwBasis(p, "2020-06-07") // aged 22
  assert.equal(b2020.band, "21toTop")
  assert.equal(b2020.rate, 8.2)
  const b2021 = nmwBasis(p, "2021-06-06") // aged 23
  assert.equal(b2021.band, "21plus")
  assert.equal(b2021.rate, 8.91)
  const y = { dateOfBirth: "2001-06-01", isApprentice: false, apprenticeStartDate: null }
  assert.equal(nmwBasis(y, "2023-05-01").band, "21toTop") // aged 21
  assert.equal(nmwBasis(y, "2023-05-01").rate, 10.18)
  assert.equal(nmwBasis(y, "2024-05-01").band, "21plus") // aged 22, top age now 21
  assert.equal(nmwBasis(y, "2024-05-01").rate, 11.44)
})

test("historical: apprentice in 2022 first year gets that year's apprentice rate", () => {
  const p = { dateOfBirth: "2000-01-01", isApprentice: true, apprenticeStartDate: "2022-01-10" }
  assert.equal(nmwBasis(p, "2022-05-01").rate, 4.81)
  assert.equal(nmwBasis(p, "2023-01-10").band, "21plus") // first year over, aged 23
  assert.equal(nmwBasis(p, "2023-01-10").rate, 9.5)
})

test("historical: before April 2020 there is no table — gap, never today's rate", () => {
  const b = nmwBasis(jake, "2019-12-01")
  assert.equal(b.rate, null)
  assert.ok(b.missing.some((m) => m.includes("statutory rate table")))
})

test("basis: apprentice under 19 gets apprentice rate", () => {
  const b = nmwBasis({ dateOfBirth: "2009-01-01", isApprentice: true, apprenticeStartDate: "2026-09-01" }, "2026-11-01")
  assert.equal(b.band, "apprentice")
  assert.equal(b.rate, 8.0)
})

test("basis: apprentice 19+ in first 12 months gets apprentice rate; after 12 months the age rate", () => {
  const p = { dateOfBirth: "2005-01-01", isApprentice: true, apprenticeStartDate: "2026-05-10" }
  assert.equal(nmwBasis(p, "2027-05-09").band, "apprentice")
  assert.equal(nmwBasis(p, "2027-05-09").rate, 8.31)
  const after = nmwBasis(p, "2027-05-10")
  assert.equal(after.band, "21plus")
  assert.equal(after.rate, 13.21)
})

test("basis: rate fixed at start of period — apprenticeship starting mid-period applies from next period", () => {
  const w1 = nmwBasis(jake, "2026-10-25")
  assert.equal(w1.band, "18to20")
  assert.equal(w1.rate, 10.85)
  const w2 = nmwBasis(jake, "2026-11-01")
  assert.equal(w2.band, "apprentice")
  assert.equal(w2.rate, 8.0)
})

test("basis: new starter uses first employed day in the period", () => {
  const p = { dateOfBirth: "2007-08-23", isApprentice: true, apprenticeStartDate: "2026-10-20" }
  assert.equal(nmwBasis(p, "2026-10-18", "2026-10-20").band, "apprentice")
})

test("basis: birthday mid-period takes effect next period", () => {
  const p = { dateOfBirth: "2005-11-04", isApprentice: false, apprenticeStartDate: null }
  assert.equal(nmwBasis(p, "2026-11-01").band, "18to20")
  assert.equal(nmwBasis(p, "2026-11-08").band, "21plus")
})

test("basis: missing DOB or apprenticeship start is a gap, never guessed", () => {
  const noDob = nmwBasis({ dateOfBirth: null, isApprentice: true, apprenticeStartDate: null }, "2025-01-01")
  assert.equal(noDob.band, null)
  assert.ok(noDob.missing.includes("date of birth"))
  const noStart = nmwBasis({ dateOfBirth: "2000-01-01", isApprentice: true, apprenticeStartDate: null }, "2026-06-01")
  assert.ok(noStart.missing.includes("apprenticeship start date"))
})

test("week: exactly £8.00 on apprentice rate = ZERO_HEADROOM", () => {
  const o = evaluateNmwWeek({ hours: 16, workedPay: 128, reducingDeductions: 0, basis: nmwBasis(jake, "2026-11-01"), gaps: [] })
  assert.equal(o.result, "ZERO_HEADROOM")
  assert.equal(o.effectiveRate, 8)
  assert.equal(isNmwException(o.result), false)
})

test("week: within 2p above = zero headroom; 3p above = pass", () => {
  const b = nmwBasis(jake, "2026-11-01")
  assert.equal(evaluateNmwWeek({ hours: 10, workedPay: 80.2, reducingDeductions: 0, basis: b, gaps: [] }).result, "ZERO_HEADROOM")
  assert.equal(evaluateNmwWeek({ hours: 10, workedPay: 80.3, reducingDeductions: 0, basis: b, gaps: [] }).result, "PASS")
})

test("week: below NMW reports the shortfall", () => {
  const o = evaluateNmwWeek({ hours: 16, workedPay: 128, reducingDeductions: 0, basis: nmwBasis(jake, "2026-10-25"), gaps: [] })
  assert.equal(o.result, "BELOW_NMW")
  assert.equal(o.shortfall, 45.6)
  assert.equal(isNmwException(o.result), true)
})

test("week: reducing deductions push pay below", () => {
  const o = evaluateNmwWeek({ hours: 10, workedPay: 80, reducingDeductions: 5, basis: nmwBasis(jake, "2026-11-01"), gaps: [] })
  assert.equal(o.result, "BELOW_NMW")
  assert.equal(o.shortfall, 5)
})

test("week: missing hours or pay = INSUFFICIENT_DATA with named gap", () => {
  const b = nmwBasis(jake, "2026-11-01")
  const o = evaluateNmwWeek({ hours: null, workedPay: 128, reducingDeductions: 0, basis: b, gaps: [] })
  assert.equal(o.result, "INSUFFICIENT_DATA")
  assert.ok(o.gaps.some((g) => g.includes("hours")))
  const u = evaluateNmwWeek({ hours: 16, workedPay: 128, reducingDeductions: 0, basis: b, gaps: ["hours not confirmed"] })
  assert.equal(u.result, "INSUFFICIENT_DATA")
})

test("wage lines: SSP and holiday excluded from NMW pay and hours", () => {
  const w = weekFromWageLines([
    { date: "2026-12-08", kind: "worked", paidMins: 390, amount: 52 },
    { date: "2026-12-09", kind: "worked", paidMins: 390, amount: 52 },
    { date: "2026-12-10", kind: "ssp", paidMins: 180, amount: 24.91 },
  ])
  assert.equal(w.hours, 13)
  assert.equal(w.workedPay, 104)
  assert.equal(w.ssp, 24.91)
})

test("payslip deductions: tax/NI/pension do not reduce NMW pay, others do", () => {
  assert.equal(payslipReducingDeductions({ totalDeductions: 21.5, tax: 0, employeeNi: 21.5, pension: 0 }), 0)
  assert.equal(payslipReducingDeductions({ totalDeductions: 30, tax: 5, employeeNi: 5, pension: 5 }), 15)
})

const terms: TermsInput = {
  isApprentice: true,
  apprenticeStartDate: "2026-10-26",
  employmentType: "employed",
  holidayAllowance: 28,
  payRates: [{ effectiveFrom: "2026-10-20", hourlyRate: 8, contractedHours: 16 }],
}

test("standing: rate/hours/entitlement change re-triggers confirmation", () => {
  const fp = termsFingerprint("contract", terms)
  const rows = [{ kind: "contract" as const, side: "individual" as const, fingerprint: fp, byName: "Jake", at: "2026-12-20T10:00:00Z" }]
  assert.equal(standingState("contract", "individual", fp, rows, null).state, "confirmed")
  const changed = termsFingerprint("contract", { ...terms, payRates: [...terms.payRates, { effectiveFrom: "2027-04-01", hourlyRate: 8.31, contractedHours: 16 }] })
  assert.notEqual(changed, fp)
  assert.equal(standingState("contract", "individual", changed, rows, null).state, "reconfirm")
  const hol = termsFingerprint("holidays", terms)
  assert.notEqual(hol, termsFingerprint("holidays", { ...terms, holidayAllowance: 20 }))
  assert.notEqual(hol, termsFingerprint("holidays", { ...terms, payRates: [{ ...terms.payRates[0], contractedHours: 20 }] }))
  assert.equal(standingState("holidays", "hr", hol, rows, null).state, "outstanding")
  assert.equal(standingState("holidays", "individual", hol, [], "No login").state, "unable")
})

test("standing: individual own login only; no override; no backdating; HR never self", () => {
  const subject = { userId: "u-jake", loginActive: true }
  assert.equal(decideStandingConfirm({ userId: "u-jake", isHr: false }, subject, "individual").ok, true)
  assert.equal(decideStandingConfirm({ userId: "u-cosmin", isHr: true }, subject, "individual").ok, false)
  assert.equal(decideStandingConfirm({ userId: "u-jake", isHr: false }, subject, "individual", "2026-10-01").ok, false)
  assert.equal(decideStandingConfirm({ userId: "u-cosmin", isHr: true }, subject, "hr").ok, true)
  assert.equal(decideStandingConfirm({ userId: "u-jake", isHr: false }, subject, "hr").ok, false)
  assert.equal(decideStandingConfirm({ userId: "u-cosmin", isHr: true }, { userId: "u-cosmin", loginActive: true }, "hr").ok, false)
  assert.equal(decideStandingConfirm({ userId: "u-x", isHr: false }, { userId: "u-x", loginActive: false }, "individual").ok, false)
})

test("retention: no policy may remove NMW records inside 6 years", () => {
  assert.deepEqual(retentionViolations(RETENTION_POLICIES), [])
  assert.equal(retentionViolations([{ table: "apprentice_payslips", keep: { years: 5 } }]).length, 1)
  assert.equal(retentionViolations([{ table: "nmw_weekly_statements", keep: "until-expired" }]).length, 1)
  assert.equal(retentionViolations([{ table: "email_log", keep: { months: 13 } }]).length, 0)
})
