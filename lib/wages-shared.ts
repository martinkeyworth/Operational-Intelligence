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
    if (line.kind === "ssp" || line.kind === "payroll") return line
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

/**
 * Dates paid under more than one kind of pay (e.g. holiday AND SSP, or
 * worked AND holiday). A day is one thing; if this is ever non-empty the
 * week is left unpriced until the hours sheet is corrected.
 */
export function doublePaidDates(lines: Pick<WageLine, "date" | "kind" | "amount">[]): string[] {
  const kinds = new Map<string, Set<string>>()
  for (const l of lines) {
    if (l.kind === "payroll") continue
    if (l.kind === "ssp" && !l.amount) continue
    const set = kinds.get(l.date) ?? new Set<string>()
    set.add(l.kind)
    kinds.set(l.date, set)
  }
  return [...kinds].filter(([, s]) => s.size > 1).map(([d]) => d).sort()
}

/** SSP outcomes where a confirmed sick working day still paid £0. */
export const ZERO_SSP_STATUSES = ["waiting", "below-lel", "exhausted", "no-rule", "no-earnings"] as const

/**
 * Sick days that should normally pay SSP but paid £0: confirmed and on a
 * qualifying day. Compliance raises one issue per day so it can't pass silently.
 */
export function zeroSspDays(
  lines: Pick<WageLine, "date" | "kind" | "amount" | "sspStatus" | "qualifyingSource">[],
): { date: string; status: string; source: string | null }[] {
  return lines
    .filter(
      (l) =>
        l.kind === "ssp" &&
        !l.amount &&
        (ZERO_SSP_STATUSES as readonly string[]).includes(l.sspStatus ?? ""),
    )
    .map((l) => ({ date: l.date, status: l.sspStatus ?? "", source: l.qualifyingSource ?? null }))
}

/**
 * The amount the payment form should default to: everything due (worked +
 * holiday + SSP) less what has already been paid.
 */
export function defaultPaymentAmount(lines: Pick<WageLine, "kind" | "amount">[], paidTotal: number): number {
  return Math.round((wageTotals(lines).gross - paidTotal) * 100) / 100
}

/** Totals of a week's lines by kind. */
export function wageTotals(lines: Pick<WageLine, "kind" | "amount">[]) {
  const sum = (k: WageLine["kind"]) =>
    Math.round(lines.filter((l) => l.kind === k).reduce((s, l) => s + (l.amount ?? 0), 0) * 100) / 100
  const worked = sum("worked")
  const holiday = sum("holiday")
  const ssp = sum("ssp")
  const payroll = sum("payroll")
  return { worked, holiday, ssp, payroll, gross: Math.round((worked + holiday + ssp + payroll) * 100) / 100 }
}

/**
 * Wages reconciliation: gross must equal the sum of its lines (worked +
 * holiday + SSP). Returns a problem description, or null when it reconciles.
 */
export function reconcileWageLines(grossPay: number | null, lines: Pick<WageLine, "kind" | "amount">[]): string | null {
  if (grossPay == null) return null
  const t = wageTotals(lines)
  if (Math.abs(t.gross - grossPay) > 0.004)
    return `Gross pay £${grossPay.toFixed(2)} doesn't match its lines (worked £${t.worked.toFixed(2)} + holiday £${t.holiday.toFixed(2)} + SSP £${t.ssp.toFixed(2)}${t.payroll ? ` + payroll £${t.payroll.toFixed(2)}` : ""} = £${t.gross.toFixed(2)}).`
  return null
}

/** Wages are due this many days after the week ends (the following Saturday). */
export const WAGE_DUE_AFTER_DAYS = 7

export type WageLine = {
  date: string
  /**
   * "payroll" = the difference between the payroll provider's payslip and the
   * hours-sheet calculation, on a week locked to payroll. It is pay for time
   * not worked (e.g. a sick day paid as basic), so it never counts as working
   * time or working pay for minimum wage.
   */
  kind: "worked" | "holiday" | "ssp" | "payroll"
  /** For payroll lines: where the figure came from. */
  note?: string
  /** For SSP lines: why the day was paid or unpaid (see SSP_STATUS_LABEL). */
  sspStatus?: string
  /** For SSP lines: how the day was judged a working day (see QUALIFYING_SOURCE_LABEL). */
  qualifyingSource?: string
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
  /** True when the week's figures are locked to the payroll provider's payslip. */
  payrollLocked: boolean
  payrollSource: string | null
  /** The hours-sheet calculation the payroll figures superseded (locked weeks only). */
  calculatedGrossPay: number | null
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
