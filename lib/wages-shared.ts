// Client-safe wage-record types and rules.
import { bandFor, bandLabel, type MinWageBand } from "@/lib/pay-shared"

export type BandProfile = {
  dateOfBirth: string | null
  isApprentice: boolean
  apprenticeStartDate: string | null
}

export type MinimumRateRow = {
  band: string
  hourlyRate: string | number
  effectiveFrom: string | Date
  createdAt: Date | string
}

function isoDay(v: string | Date): string {
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)
}

/** The row in force on a date: latest effective date, then latest entry. */
export function minimumInForce(rows: MinimumRateRow[], band: MinWageBand, date: string): number | null {
  let best: MinimumRateRow | null = null
  for (const r of rows) {
    if (r.band !== band || isoDay(r.effectiveFrom) > date) continue
    if (
      !best ||
      isoDay(r.effectiveFrom) > isoDay(best.effectiveFrom) ||
      (isoDay(r.effectiveFrom) === isoDay(best.effectiveFrom) &&
        new Date(r.createdAt).getTime() > new Date(best.createdAt).getTime())
    )
      best = r
  }
  return best ? Number(best.hourlyRate) : null
}

/**
 * Re-run the minimum-wage check on priced lines against the current band
 * rules and minimum-wage table. Never changes hours, rates or amounts.
 */
export function checkMinimumWage(
  lines: WageLine[],
  profile: BandProfile,
  minimums: MinimumRateRow[],
): { lines: WageLine[]; issues: string[]; belowMinimum: boolean } {
  const issues = new Set<string>()
  const checked = lines.map((line) => {
    // SSP is a statutory weekly amount, not an hourly wage — minimum wage doesn't apply.
    if (line.kind === "ssp") return line
    const { band, missing, reason } = bandFor(profile, line.date)
    const minimumRate = band ? minimumInForce(minimums, band, line.date) : null
    if (line.hourlyRate == null) issues.add("No hourly rate is set for one or more paid days.")
    if (missing) issues.add(`Add their ${missing} to check minimum wage.`)
    if (band && minimumRate == null)
      issues.add(`No minimum wage is set for the ${bandLabel(band)} band on ${line.date}.`)
    const below = line.hourlyRate != null && minimumRate != null && line.hourlyRate < minimumRate
    if (below) issues.add("The hourly rate is below minimum wage on one or more days.")
    return { ...line, band, bandReason: reason, minimumRate, below }
  })
  return { lines: checked, issues: [...issues], belowMinimum: checked.some((l) => l.below) }
}

/** Wages are due this many days after the week ends (the following Saturday). */
export const WAGE_DUE_AFTER_DAYS = 7

export type WageLine = {
  date: string
  kind: "worked" | "holiday" | "ssp"
  /** For SSP lines: why the day was paid or unpaid (see SSP_STATUS_LABEL). */
  sspStatus?: string
  paidMins: number
  hourlyRate: number | null
  amount: number | null
  band: MinWageBand | null
  /** Why that band applied (age, apprenticeship year). */
  bandReason?: string
  minimumRate: number | null
  below: boolean
}

export type WagePayment = {
  id: number
  amount: number
  paidOn: string
  method: "bank" | "cash"
  bankReference: string | null
  note: string | null
  recordedByName: string
  createdAt: string
}

export type WageStatus = "unpriced" | "due" | "overdue" | "part-paid" | "paid" | "overpaid"

export type WageView = {
  id: number
  barberId: number
  weekEnding: string
  paidMins: number
  grossPay: number | null
  lines: WageLine[]
  issues: string[]
  belowMinimum: boolean
  dueDate: string
  calculatedAt: string
  paidTotal: number
  balance: number | null
  payments: WagePayment[]
  /** False when HR has reopened the hours since this was calculated. */
  hoursConfirmed: boolean
  status: WageStatus
}

export function wageStatus(w: {
  grossPay: number | null
  paidTotal: number
  balance: number | null
  dueDate: string
  today: string
}): WageStatus {
  if (w.grossPay == null || w.balance == null) return "unpriced"
  if (w.balance < -0.004) return "overpaid"
  if (w.balance <= 0.004) return "paid"
  if (w.today > w.dueDate) return "overdue"
  return w.paidTotal > 0 ? "part-paid" : "due"
}

/**
 * THE single definition of an owed week, shared by the Wages ledger and the
 * Compliance checks so the two always reconcile: anything not paid in full.
 */
export const OWED_STATUSES: WageStatus[] = ["unpriced", "due", "overdue", "part-paid"]
export function isOwed(status: WageStatus): boolean {
  return OWED_STATUSES.includes(status)
}

export const WAGE_STATUS_LABEL: Record<WageStatus, string> = {
  unpriced: "Can't calculate",
  due: "Due",
  overdue: "Overdue",
  "part-paid": "Part paid",
  paid: "Paid",
  overpaid: "Overpaid",
}

/** Payments can be removed only shortly after they are recorded (to fix typos). */
export const PAYMENT_CORRECTION_WINDOW_MS = 24 * 60 * 60 * 1000
