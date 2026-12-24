import { test } from "node:test"
import assert from "node:assert/strict"
import { PAYSLIP_EVIDENCE, STATED_PERIODS, checkPayslipEvidence, periodGaps } from "../lib/nmw/history-shared"

const ev = (k: string) => PAYSLIP_EVIDENCE.find((e) => e.key === k)!
const period = (k: string) => STATED_PERIODS.find((p) => p.key === k)!

test("Connor's week 19 Aug 2022 runs at the corrected £4.81 and passes, correction kept visible", () => {
  const e = ev("connor-2022-w19")
  assert.equal(e.rate, 4.81)
  assert.equal(e.hours, 37.5)
  assert.equal(e.gross, 180.38)
  const c = checkPayslipEvidence(e)
  assert.equal(c.result, "PASS")
  assert.equal(c.shortfall, 0)
  assert.equal(c.minRate, 4.81)
  assert.equal(c.minPay, 180.38)
  assert.match(e.correction ?? "", /£4\.30\/hr in error/)
  assert.match(e.correction ?? "", /Ravi/)
  assert.deepEqual(e.versions.map((v) => [v.rate, v.hours, v.gross]), [[4.3, 39.5, 169.85], [4.3, 37.5, 161.25]])
})

test("Ravi passes at the Apr 2022 apprentice rate; Cosmin passes at the top rate", () => {
  const r = checkPayslipEvidence(ev("ravi-2022-w19"))
  assert.equal(r.result, "PASS")
  assert.equal(r.tableLabel, "April 2022")
  const c = checkPayslipEvidence(ev("cosmin-2022-w19"))
  assert.equal(c.result, "PASS")
  assert.equal(c.minRate, 9.5)
  assert.equal(ev("cosmin-2022-w19").gross, 600.6)
})

test("evidence never carries NI numbers", () => {
  const text = JSON.stringify(PAYSLIP_EVIDENCE)
  assert.doesNotMatch(text, /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/)
  for (const e of PAYSLIP_EVIDENCE) assert.equal("niNumber" in e, false)
})

test("payroll overrides: Cosmin and Daniel on payroll from Jul 2020 (not Apr 2021); Connor Aug–Dec 2022", () => {
  assert.equal(period("cosmin-employed").fromMonth, "2020-07")
  assert.equal(period("cosmin-employed").periodTo, "2022-10-25")
  assert.equal(period("daniel-somerset-employed").fromMonth, "2020-07")
  assert.equal(period("daniel-somerset-employed").toMonth, "2022-04")
  assert.doesNotMatch(period("daniel-somerset-employed").note ?? "", /from April 2021/)
  const c = period("connor-breen-apprentice")
  assert.equal(c.barberId, 27)
  assert.equal(c.kind, "apprentice")
  assert.equal(c.toMonth, "2022-12")
  const gaps = periodGaps(c, { dateOfBirth: null, apprenticeStartDate: null, payslips: 0, wageWeeks: 0, evidenceWeeks: 1 })
  assert.ok(gaps.includes("exact start date (first payroll payment 12 Aug 2022)"))
  assert.ok(gaps.includes("exact end date (last payroll payment ~9 Dec 2022 (uncertain))"))
  assert.ok(gaps.some((g) => g.includes("rest of the period") && g.includes("1 week on file")))
})
