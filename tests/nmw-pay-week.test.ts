import { test } from "node:test"
import assert from "node:assert/strict"
import { nmwWeekFor, type PersonWeek } from "../lib/nmw/compute-shared"

const wk = (over: Partial<PersonWeek>): PersonWeek =>
  ({
    source: "wage-record",
    ref: "x",
    periodStart: null,
    periodEnd: null,
    payDate: null,
    confirmations: [],
    hrException: null,
    ...over,
  }) as PersonWeek

test("pay-confirm NMW: exact wage-record week wins over a covering payslip", () => {
  const weeks = [
    wk({ source: "payslip", ref: "slip", periodStart: "2026-10-01", periodEnd: "2026-10-31" }),
    wk({ source: "wage-record", ref: "wage", periodStart: "2026-10-18", periodEnd: "2026-10-24" }),
  ]
  assert.equal(nmwWeekFor(weeks, "2026-10-24")?.ref, "wage")
})

test("pay-confirm NMW: payslip matched only when its stated period covers the week", () => {
  const weeks = [wk({ source: "payslip", ref: "slip", periodStart: "2026-10-01", periodEnd: "2026-10-31" })]
  assert.equal(nmwWeekFor(weeks, "2026-10-17")?.ref, "slip")
  assert.equal(nmwWeekFor(weeks, "2026-11-07"), null)
})

test("pay-confirm NMW: payslip with no stated period is never matched by pay date", () => {
  const weeks = [wk({ source: "payslip", ref: "slip", payDate: "2026-10-24" })]
  assert.equal(nmwWeekFor(weeks, "2026-10-24"), null)
})
