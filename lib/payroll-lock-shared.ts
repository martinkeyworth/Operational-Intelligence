import type { WageLine } from "./wages-shared"

/**
 * Payroll lock: a wage week whose figures come from the payroll provider's
 * payslip (e.g. TaxAssist). Recalculating from the hours sheet must never
 * rebuild a locked week; the hours sheet stays the record of hours worked and
 * its calculation is kept beside the payroll figures as superseded.
 */

export function isPayrollLocked(r: { payrollLockedAt?: unknown }): boolean {
  return r.payrollLockedAt != null
}

export type PayrollFigures = {
  /** Paid minutes on the payslip (hours × 60). */
  paidMins: number
  grossPay: number
  hourlyRate: number
}

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Lines for a payroll-locked week: the hours actually worked (and any
 * holiday) stay as calculated from the hours sheet; SSP the payslip didn't pay
 * is dropped; any difference to the payslip gross is one "payroll" line dated
 * the week ending. Gross therefore always equals the payslip gross.
 */
export function payrollLockedLines(
  calculated: WageLine[],
  weekEnding: string,
  p: PayrollFigures,
  note: string,
): WageLine[] {
  const kept = calculated.filter((l) => l.kind === "worked" || l.kind === "holiday")
  const keptPay = r2(kept.reduce((s, l) => s + (l.amount ?? 0), 0))
  const keptMins = kept.reduce((s, l) => s + l.paidMins, 0)
  const diff = r2(p.grossPay - keptPay)
  if (Math.abs(diff) < 0.005) return kept
  return [
    ...kept,
    {
      date: weekEnding,
      kind: "payroll",
      note,
      paidMins: p.paidMins - keptMins,
      hourlyRate: p.hourlyRate,
      amount: diff,
      band: null,
      minimumRate: null,
      below: false,
    },
  ]
}

/** Balance on a week after payments: positive = owed to the person, negative = overpaid. */
export function payrollBalance(grossPay: number, payments: number[]): number {
  return r2(grossPay - payments.reduce((s, n) => s + n, 0))
}
