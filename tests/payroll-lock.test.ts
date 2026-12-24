import { test } from "node:test"
import assert from "node:assert/strict"
import { isPayrollLocked, payrollBalance, payrollLockedLines } from "../lib/payroll-lock-shared"
import { doublePaidDates, reconcileWageLines, wageTotals, type WageLine } from "../lib/wages-shared"
import { weekFromWageLines } from "../lib/nmw/nmw-shared"

const worked = (date: string, mins: number): WageLine => ({
  date,
  kind: "worked",
  paidMins: mins,
  hourlyRate: 8,
  amount: (mins / 60) * 8,
  band: "apprentice",
  minimumRate: 8,
  below: false,
})
const ssp = (date: string, amount: number): WageLine => ({
  date,
  kind: "ssp",
  paidMins: 0,
  hourlyRate: null,
  amount,
  band: null,
  minimumRate: null,
  below: false,
  sspStatus: "ssp",
})
const NOTE = "TaxAssist revised payroll 24 Dec 2026"

test("locked week: gross equals payslip, worked hours kept, SSP replaced by payroll line", () => {
  const calc = [worked("2026-12-08", 420), worked("2026-12-10", 180), worked("2026-12-11", 180), ssp("2026-12-12", 24.91)]
  const lines = payrollLockedLines(calc, "2026-12-12", { paidMins: 960, grossPay: 128, hourlyRate: 8 }, NOTE)
  assert.equal(wageTotals(lines).gross, 128)
  assert.equal(lines.filter((l) => l.kind === "worked").length, 3)
  assert.equal(lines.some((l) => l.kind === "ssp"), false)
  const p = lines.find((l) => l.kind === "payroll")!
  assert.equal(p.amount, 24)
  assert.equal(p.paidMins, 180)
  assert.equal(reconcileWageLines(128, lines), null)
})

test("payroll line never counts as working time for minimum wage", () => {
  const calc = [worked("2026-11-10", 420), worked("2026-11-12", 180), worked("2026-11-13", 180)]
  const lines = payrollLockedLines(calc, "2026-11-14", { paidMins: 960, grossPay: 128, hourlyRate: 8 }, NOTE)
  const w = weekFromWageLines(lines)
  assert.equal(w.hours, 13)
  assert.equal(w.workedPay, 104)
})

test("payroll line dated on a worked day is not a double payment", () => {
  const calc = [worked("2026-12-19", 480)]
  const lines = payrollLockedLines(calc, "2026-12-19", { paidMins: 960, grossPay: 128, hourlyRate: 8 }, NOTE)
  assert.deepEqual(doublePaidDates(lines), [])
})

test("no payroll line when the calculation already matches the payslip", () => {
  const calc = [worked("2026-10-20", 480), worked("2026-10-22", 480)]
  const lines = payrollLockedLines(calc, "2026-10-24", { paidMins: 960, grossPay: 128, hourlyRate: 8 }, NOTE)
  assert.equal(lines.length, 2)
})

test("balances: owed positive, overpaid negative", () => {
  assert.equal(payrollBalance(128, [72, 32]), 24)
  assert.equal(payrollBalance(128, [104, 24.91]), -0.91)
  assert.equal(payrollBalance(128, [128]), 0)
})

test("lock detection", () => {
  assert.equal(isPayrollLocked({ payrollLockedAt: null }), false)
  assert.equal(isPayrollLocked({ payrollLockedAt: new Date() }), true)
})
