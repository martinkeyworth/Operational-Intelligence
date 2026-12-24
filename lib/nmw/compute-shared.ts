/**
 * Applies the NMW engine to raw pay records — pure, so the live loader, the
 * HMRC extract and the tests all share one calculation.
 */
import {
  bandLabel,
  evaluateNmwWeek,
  nmwBasis,
  payslipReducingDeductions,
  tableOn,
  weekFromWageLines,
  type NmwBasis,
  type NmwPerson,
  type NmwWeekOutcome,
  type WageLineLite,
} from "@/lib/nmw/nmw-shared"

export type RawPerson = NmwPerson & {
  barberId: number
  name: string
  active: boolean
  suspended: boolean
  role: string | null
  siteName: string | null
  leavingDate: string | null
  employmentType: string | null
  employmentEvidenced: boolean
}

export type RawWageWeek = {
  weekEnding: string
  lines: WageLineLite[]
  grossPay: number | null
  hoursStatus: string | null
  payrollLocked?: boolean
}

export type RawPayslip = {
  id: number
  payDate: string
  periodStart: string | null
  periodEnd: string | null
  taxYear: string | null
  taxWeek: number | null
  basicHours: number | null
  hoursPaid: number | null
  grossPay: number | null
  sspPaid: number | null
  tax: number | null
  employeeNi: number | null
  pension: number | null
  totalDeductions: number | null
  netPay: number | null
  rate: number | null
}

export type WeekConfirmation = {
  side: "individual" | "manager"
  byName: string
  at: string
  outcome: string | null
}

export type PersonWeek = {
  source: "wage-record" | "payslip"
  ref: string
  /** Pay reference period. Null when the record does not say. */
  periodStart: string | null
  periodEnd: string | null
  payDate: string | null
  basis: NmwBasis
  bandName: string | null
  hours: number | null
  grossPay: number | null
  ssp: number
  holiday: number
  deductions: number
  outcome: NmwWeekOutcome
  confirmations: WeekConfirmation[]
  hrException: string | null
  /** Wage record whose figures were locked to payroll. */
  payrollLocked?: boolean
  /** Records for the same pay week folded into this one (counted once). */
  alsoEvidencedBy?: string[]
}

const isoMinusDays = (iso: string, days: number) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

export function wageWeekToPersonWeek(
  p: RawPerson,
  w: RawWageWeek,
  firstEmployedDay: string | null,
  confirmations: WeekConfirmation[],
  hrException: string | null,
): PersonWeek {
  const periodStart = isoMinusDays(w.weekEnding, 6)
  const basis = nmwBasis(p, periodStart, firstEmployedDay)
  const t = weekFromWageLines(w.lines)
  const gaps: string[] = []
  if (w.hoursStatus !== "confirmed") gaps.push("hours not confirmed by the manager")
  if (t.unpriced) gaps.push("a worked day has no rate")
  const outcome = evaluateNmwWeek({ hours: t.hours, workedPay: t.workedPay, reducingDeductions: 0, basis, gaps })
  return {
    source: "wage-record",
    ref: `wage w/e ${w.weekEnding}`,
    periodStart,
    periodEnd: w.weekEnding,
    payDate: null,
    basis,
    bandName: basis.band ? bandLabel(basis.band, tableOn(basis.basisDate)) : null,
    hours: t.hours,
    grossPay: w.grossPay,
    ssp: t.ssp,
    holiday: t.holiday,
    deductions: 0,
    outcome,
    confirmations,
    hrException,
    payrollLocked: !!w.payrollLocked,
  }
}

export function payslipToPersonWeek(p: RawPerson, s: RawPayslip, hrException: string | null): PersonWeek {
  const gaps: string[] = []
  if (!s.periodStart) gaps.push("pay reference period dates not on the payslip")
  // Rate basis is fixed on the period start; without it the pay date is shown only for reference.
  const basis = nmwBasis(p, s.periodStart ?? s.payDate)
  const hours = s.basicHours ?? s.hoursPaid
  const ssp = s.sspPaid ?? 0
  const workedPay = s.grossPay == null ? null : Math.round((s.grossPay - ssp) * 100) / 100
  const deductions = payslipReducingDeductions(s)
  const outcome = evaluateNmwWeek({ hours, workedPay, reducingDeductions: deductions, basis, gaps })
  return {
    source: "payslip",
    ref: `payslip #${s.id}${s.taxYear ? ` (${s.taxYear} wk ${s.taxWeek ?? "?"})` : ""}`,
    periodStart: s.periodStart,
    periodEnd: s.periodEnd,
    payDate: s.payDate,
    basis,
    bandName: basis.band ? bandLabel(basis.band, tableOn(basis.basisDate)) : null,
    hours,
    grossPay: s.grossPay,
    ssp,
    holiday: 0,
    deductions,
    outcome,
    confirmations: [],
    hrException,
  }
}

export type PersonSummary = {
  weeks: number
  checked: number
  pass: number
  zeroHeadroom: number
  below: number
  insufficient: number
  shortfall: number
  topGaps: string[]
}

export function summarise(weeks: PersonWeek[]): PersonSummary {
  const s: PersonSummary = { weeks: weeks.length, checked: 0, pass: 0, zeroHeadroom: 0, below: 0, insufficient: 0, shortfall: 0, topGaps: [] }
  const gapCount = new Map<string, number>()
  for (const w of weeks) {
    const r = w.outcome.result
    if (r === "INSUFFICIENT_DATA") {
      s.insufficient++
      for (const g of w.outcome.gaps) gapCount.set(g, (gapCount.get(g) ?? 0) + 1)
      continue
    }
    s.checked++
    if (r === "PASS") s.pass++
    if (r === "ZERO_HEADROOM") s.zeroHeadroom++
    if (r === "BELOW_NMW") {
      s.below++
      s.shortfall = Math.round((s.shortfall + w.outcome.shortfall) * 100) / 100
    }
  }
  s.topGaps = [...gapCount.entries()].sort((a, b) => b[1] - a[1]).map(([g, n]) => `${g} (${n})`)
  return s
}

/**
 * One pay week is counted once. When a wage-record week and a payslip whose
 * stated pay period covers that week both exist, the payroll figures win:
 * a payroll-locked wage record (it already carries the payroll figures and the
 * week's confirmations) is kept and the payslip is folded into it; an unlocked
 * wage record is replaced by the payslip. Payslips without a stated period are
 * never matched, so they always stay in the list.
 */
export function dedupePayWeeks(weeks: PersonWeek[]): PersonWeek[] {
  const drop = new Set<PersonWeek>()
  const evidencedBy = new Map<PersonWeek, string[]>()
  for (const slip of weeks) {
    if (slip.source !== "payslip" || slip.periodStart == null || slip.periodEnd == null) continue
    const covered = weeks.filter(
      (w) => w.source === "wage-record" && !drop.has(w) && w.periodEnd != null && slip.periodStart! <= w.periodEnd && w.periodEnd <= slip.periodEnd!,
    )
    if (covered.length === 0) continue
    const locked = covered.filter((w) => w.payrollLocked)
    if (locked.length > 0) {
      drop.add(slip)
      for (const w of locked) evidencedBy.set(w, [...(evidencedBy.get(w) ?? []), slip.ref])
      for (const w of covered) if (!w.payrollLocked) drop.add(w)
    } else {
      for (const w of covered) drop.add(w)
      evidencedBy.set(slip, [...(evidencedBy.get(slip) ?? []), ...covered.map((w) => w.ref)])
    }
  }
  return weeks
    .filter((w) => !drop.has(w))
    .map((w) => (evidencedBy.has(w) ? { ...w, alsoEvidencedBy: [...(w.alsoEvidencedBy ?? []), ...evidencedBy.get(w)!] } : w))
}

/**
 * The NMW check for one pay week (Sun–Sat, keyed by its Saturday). A wage record
 * for that exact week wins; otherwise a payslip whose stated pay period covers it.
 * A payslip with no stated period is never matched by pay date alone.
 */
export function nmwWeekFor(weeks: PersonWeek[], weekEnding: string): PersonWeek | null {
  const wage = weeks.find((w) => w.source === "wage-record" && w.periodEnd === weekEnding)
  if (wage) return wage
  return (
    weeks.find(
      (w) => w.source === "payslip" && w.periodStart != null && w.periodEnd != null && w.periodStart <= weekEnding && weekEnding <= w.periodEnd,
    ) ?? null
  )
}
