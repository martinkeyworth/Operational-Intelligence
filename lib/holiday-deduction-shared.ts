// Stage 12 amend: rota-driven holiday deduction (pure, client-safe).
//
// Rules (Martin, 17 Dec 2026):
// - Christmas Day and New Year's Day are the ONLY recognised holidays: never
//   deducted, rostered or not. No substitute day is invented when they fall on
//   a weekend (decided by Martin, 17 Dec 2026: substitute days are never recognised).
// - Every other day, including Boxing Day and other bank holidays: rostered and
//   off with a manager-confirmed reason of "holiday" deducts that day's rostered
//   hours. Not rostered = no deduction. Rostered and worked = no deduction.
// - No deduction until the manager confirms the reason. Sickness goes to the
//   sickness/SSP route, never holiday.
// - The accrual guard applies: a deduction that exceeds accrued available
//   entitlement is blocked with the figures shown.
// - Self-employed: no entitlement, accrual or deduction.

import {
  decideHolidayRequest,
  recognisedHolidayOn,
  type EmploymentBasis,
  type HolidayFigures,
} from "@/lib/confirmation-rules-shared"

export const DEDUCTION_RULE_VERSION = "rota-driven-2026-12-v1"

/** England & Wales bank holidays (gov.uk). Used for labelling only; deduction is rota-driven. */
export const BANK_HOLIDAYS_EW: Record<string, string> = {
  "2026-01-01": "New Year's Day",
  "2026-04-03": "Good Friday",
  "2026-04-06": "Easter Monday",
  "2026-05-04": "Early May bank holiday",
  "2026-05-25": "Spring bank holiday",
  "2026-08-31": "Summer bank holiday",
  "2026-12-25": "Christmas Day",
  "2026-12-28": "Boxing Day (substitute day)",
  "2027-01-01": "New Year's Day",
  "2027-03-26": "Good Friday",
  "2027-03-29": "Easter Monday",
  "2027-05-03": "Early May bank holiday",
  "2027-05-31": "Spring bank holiday",
  "2027-08-30": "Summer bank holiday",
  "2027-12-27": "Christmas Day (substitute day)",
  "2027-12-28": "Boxing Day (substitute day)",
}

/** Public-holiday name for a date: the bank-holiday list, plus 26 Dec itself (Boxing Day). */
export function publicHolidayOn(iso: string): string | null {
  if (BANK_HOLIDAYS_EW[iso]) return BANK_HOLIDAYS_EW[iso]
  if (iso.slice(5) === "12-26") return "Boxing Day"
  return null
}

/** Dates in `year` the deduction ledger always reviews: recognised holidays + bank/public holidays. */
export function reviewDatesForYear(year: number): string[] {
  const ys = String(year)
  const set = new Set(Object.keys(BANK_HOLIDAYS_EW).filter((d) => d.startsWith(ys)))
  set.add(`${ys}-12-25`)
  set.add(`${ys}-01-01`)
  set.add(`${ys}-12-26`)
  return [...set].sort()
}

export type AbsenceReason = "worked" | "holiday" | "recognised-holiday" | "sickness" | "other-authorised" | "unauthorised"

export const ABSENCE_REASON_LABEL: Record<AbsenceReason, string> = {
  worked: "Worked",
  holiday: "Holiday",
  "recognised-holiday": "Recognised holiday",
  sickness: "Sickness",
  "other-authorised": "Other authorised absence",
  unauthorised: "Unauthorised absence",
}

export const ABSENCE_REASONS = Object.keys(ABSENCE_REASON_LABEL) as AbsenceReason[]

export type DayInput = {
  date: string
  /** Rostered paid hours on that date from the rota IN FORCE on that date. 0 = not rostered. */
  rosteredHours: number
  /** Effective-from of the rota pattern/change the hours came from (period-correctness evidence). */
  rotaSource: string | null
  /** True/false from the confirmed hours sheet; null when no hours sheet covers the date. */
  worked: boolean | null
  /** Manager-confirmed reason; null = not confirmed yet. */
  reason: AbsenceReason | null
  confirmedByName: string | null
  confirmedAt: string | null
  /**
   * Hours deducted when the deduction was confirmed. Once set, it is used
   * instead of today's rota so a later rota/contract change can't rewrite history.
   */
  snapshotHours: number | null
  /** The day is already deducted through an approved holiday booking (don't double-count). */
  coveredByBooking: boolean
}

export type DayOutcome =
  | "not-applicable"
  | "recognised-holiday"
  | "not-rostered"
  | "worked"
  | "awaiting-confirmation"
  | "sickness-route"
  | "no-deduction-reason"
  | "deduct"
  | "deducted-via-booking"
  | "blocked-insufficient"
  | "invalid-reason"

export type DayDecision = {
  outcome: DayOutcome
  hoursToDeduct: number
  explanation: string
  /** Needs the person's manager to confirm the reason before anything is applied. */
  needsManager: boolean
}

const r4 = (n: number) => Math.round(n * 10000) / 10000
const fmtH = (h: number) => `${Math.round(h * 100) / 100}h`

/** Everything except the accrual guard, which needs the running balance (see buildDeductionLedger). */
export function decideDay(basis: EmploymentBasis, d: DayInput): DayDecision {
  const none = (outcome: DayOutcome, explanation: string, needsManager = false): DayDecision => ({
    outcome, hoursToDeduct: 0, explanation, needsManager,
  })
  if (basis === "self-employed") return none("not-applicable", "Self-employed: no holiday entitlement, accrual or deduction.")
  const recognised = recognisedHolidayOn(d.date)
  if (recognised) return none("recognised-holiday", `${recognised} is a recognised holiday: never deducted, rostered or not.`)
  if (d.reason === "recognised-holiday")
    return none("invalid-reason", "Only Christmas Day and New Year's Day are recognised holidays. Pick another reason.", true)
  const rostered = (d.snapshotHours ?? d.rosteredHours) > 0
  if (!rostered) return none("not-rostered", "Not rostered that day: no deduction.")
  if (d.worked === true || d.reason === "worked") return none("worked", "Rostered and worked: no deduction.")
  if (d.reason == null)
    return none("awaiting-confirmation", "Rostered and not recorded as worked. The manager must confirm the reason before anything is deducted.", true)
  if (d.reason === "sickness") return none("sickness-route", "Sickness: handled through the sickness/SSP record, not holiday.")
  if (d.reason !== "holiday") return none("no-deduction-reason", `${ABSENCE_REASON_LABEL[d.reason]}: not taken from holiday entitlement.`)
  const hours = r4(d.snapshotHours ?? d.rosteredHours)
  if (d.coveredByBooking)
    return { outcome: "deducted-via-booking", hoursToDeduct: 0, explanation: `Already deducted (${fmtH(hours)}) through the approved holiday booking.`, needsManager: false }
  return { outcome: "deduct", hoursToDeduct: hours, explanation: `Holiday on a rostered day: deduct the ${fmtH(hours)} rostered.`, needsManager: false }
}

export type OpeningBalance = {
  accruedHours: number | null
  carriedInHours: number
  takenHours: number
  approvedAheadHours: number
  pendingReservedHours: number
}

export type LedgerRow = DayInput & {
  publicHoliday: string | null
  recognised: boolean
  outcome: DayOutcome
  hoursDeducted: number
  explanation: string
  needsManager: boolean
  /** Available accrued hours after this row (null when it can't be calculated). */
  balanceAfter: number | null
  figures: HolidayFigures | null
}

/**
 * Per-day calculation in date order. Each "deduct" day is put through the same
 * accrual guard as a holiday request; if it doesn't fit, it's blocked (not
 * deducted) and the figures are kept for the person and manager to see.
 */
export function buildDeductionLedger(basis: EmploymentBasis, opening: OpeningBalance, days: DayInput[]): LedgerRow[] {
  let taken = opening.takenHours
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date))
  return sorted.map((d) => {
    const base = { ...d, publicHoliday: publicHolidayOn(d.date), recognised: recognisedHolidayOn(d.date) != null }
    const dec = decideDay(basis, d)
    const avail = () =>
      opening.accruedHours == null
        ? null
        : r4(opening.accruedHours + opening.carriedInHours - taken - opening.approvedAheadHours - opening.pendingReservedHours)
    if (dec.outcome !== "deduct")
      return { ...base, ...dec, hoursDeducted: 0, balanceAfter: basis === "self-employed" ? null : avail(), figures: null }
    const guard = decideHolidayRequest({
      basis,
      accruedHours: opening.accruedHours,
      carriedInHours: opening.carriedInHours,
      takenHours: taken,
      approvedAheadHours: opening.approvedAheadHours,
      pendingReservedHours: opening.pendingReservedHours,
      requestedHours: dec.hoursToDeduct,
    })
    if (guard.decision === "allow") {
      taken = r4(taken + dec.hoursToDeduct)
      return { ...base, ...dec, hoursDeducted: dec.hoursToDeduct, balanceAfter: avail(), figures: guard.figures }
    }
    return {
      ...base,
      outcome: "blocked-insufficient" as const,
      hoursToDeduct: dec.hoursToDeduct,
      explanation: guard.decision === "decline" ? `Blocked. ${guard.reason}` : guard.reason,
      needsManager: true,
      hoursDeducted: 0,
      balanceAfter: avail(),
      figures: guard.decision === "decline" ? guard.figures : null,
    }
  })
}

export const ledgerDeductedHours = (rows: LedgerRow[]) => r4(rows.reduce((s, r) => s + r.hoursDeducted, 0))

/** Validates a manager's reason confirmation before it is stored. */
export function checkReasonConfirmation(date: string, reason: unknown): { ok: true; reason: AbsenceReason } | { ok: false; error: string } {
  if (typeof reason !== "string" || !ABSENCE_REASONS.includes(reason as AbsenceReason))
    return { ok: false, error: "Choose a reason for the day." }
  if (reason === "recognised-holiday" && !recognisedHolidayOn(date))
    return { ok: false, error: "Only Christmas Day and New Year's Day are recognised holidays." }
  return { ok: true, reason: reason as AbsenceReason }
}

/** hr_audit_log payload for a confirmed reason / applied deduction. */
export function deductionAuditEntry(row: LedgerRow, actorName: string) {
  return {
    action: row.hoursDeducted > 0 ? "holiday.day_deducted" : "holiday.day_reason_confirmed",
    summary: `${row.date}: ${row.reason ? ABSENCE_REASON_LABEL[row.reason] : "no reason"} confirmed by ${actorName}. ${row.explanation}`,
    details: {
      ruleVersion: DEDUCTION_RULE_VERSION,
      date: row.date,
      rosteredHours: row.rosteredHours,
      rotaSource: row.rotaSource,
      recognised: row.recognised,
      publicHoliday: row.publicHoliday,
      reason: row.reason,
      outcome: row.outcome,
      hoursDeducted: row.hoursDeducted,
      balanceAfter: row.balanceAfter,
    },
  }
}
