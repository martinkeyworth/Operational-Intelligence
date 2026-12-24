import { test } from "node:test"
import assert from "node:assert/strict"
import {
  payrollTypeFor,
  apprenticeRateOn,
  PAYROLL_TYPE_ROWS,
  PAYROLL_TYPE_EVIDENCE,
  CHECKLIST_191_AUTO,
} from "../lib/nmw/payroll-overrides-shared"
import { payrollLeaverType, employmentStatus } from "../lib/people/employment-type-shared"

test("apprentice rate lookup follows April tables", () => {
  assert.equal(apprenticeRateOn("2021-04-30"), 4.3)
  assert.equal(apprenticeRateOn("2022-08-12"), 4.81)
  assert.equal(apprenticeRateOn("2026-05-08"), 8)
  assert.equal(apprenticeRateOn("2019-01-01"), null)
})

test("apprentice only when every observation matches the apprentice rate", () => {
  assert.equal(payrollTypeFor([{ date: "2021-05-28", rate: 4.3, hours: 37.5, source: "x" }]).type, "apprentice")
  assert.equal(payrollTypeFor([{ date: "2021-05-28", rate: 4.3, hours: 37.5, source: "x" }, { date: "2022-08-12", rate: 14.3, hours: 42, source: "x" }]).type, "employed")
  assert.equal(payrollTypeFor([]).type, "employed")
  assert.equal(payrollTypeFor([{ date: "2025-01-03", rate: 6.4, hours: 0, source: "x" }]).type, "employed")
})

test("every payroll person has at least one history row and no duplicates", () => {
  const ids = PAYROLL_TYPE_ROWS.flatMap((p) => p.rowIds)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(PAYROLL_TYPE_ROWS.every((p) => p.rowIds.length > 0))
})

test("#191 auto rules are unique prefixes", () => {
  const p = CHECKLIST_191_AUTO.map((r) => r.prefix)
  assert.equal(new Set(p).size, p.length)
})

const row = (value: string | null, from: string, evidence: string | null) => ({ id: 1, value, effectiveFrom: from, evidence, dateEvidenced: true }) as never

test("leaver label from a payroll-evidenced spell followed by end of payroll", () => {
  const rows = [row("employed", "2021-04-26", `${PAYROLL_TYPE_EVIDENCE}. Established: Apprentice — x`), row(null, "2021-08-01", "end")]
  assert.equal(payrollLeaverType(rows), "Apprentice")
  assert.equal(payrollLeaverType([row("employed", "2021-04-26", "other"), row(null, "2021-08-01", "end")]), null)
  const s = employmentStatus(rows, "2026-12-24", { inactive: true })
  assert.equal(s.label, "Left payroll — was Apprentice")
  assert.equal(s.leftPayroll, true)
  assert.notEqual(employmentStatus(rows, "2026-12-24", { inactive: false }).label, "Left payroll — was Apprentice")
})
