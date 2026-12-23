/**
 * Historical employment / apprenticeship periods — pure, client-safe.
 *
 * Some people who must be in the HMRC extract were employed or apprentices
 * before the app existed (Luke, Ravi, Cosmin, Daniel Somerset). Their periods
 * are recorded here as stated, with every missing input named as a gap for HR
 * to complete from accountant / payroll records. Nothing is estimated.
 */

export type PeriodKind = "employed" | "apprentice"

export type EmploymentPeriod = {
  key: string
  /** Live barbers row, or null when the person has no record in the app. */
  barberId: number | null
  personName: string
  kind: PeriodKind
  role: string
  /** Exact dates when evidenced; otherwise null with the stated years kept. */
  periodFrom: string | null
  periodTo: string | null
  fromYear: number | null
  toYear: number | null
  datesEvidenced: boolean
  source: string
  statedOn: string
}

const STATED = "Stated by Martin Wallis-Keyworth (CEO), 23 Dec 2026"

export const STATED_PERIODS: EmploymentPeriod[] = [
  {
    key: "luke-apprentice",
    barberId: 4,
    personName: "Luke Dilly",
    kind: "apprentice",
    role: "Apprentice barber",
    periodFrom: null,
    periodTo: null,
    fromYear: null,
    toYear: null,
    datesEvidenced: false,
    source: STATED,
    statedOn: "2026-12-23",
  },
  {
    key: "ravi-apprentice",
    barberId: 3,
    personName: "Ravi Bhachoo",
    kind: "apprentice",
    role: "Apprentice barber",
    periodFrom: null,
    periodTo: null,
    fromYear: null,
    toYear: null,
    datesEvidenced: false,
    source: STATED,
    statedOn: "2026-12-23",
  },
  {
    key: "daniel-somerset-employed",
    barberId: null,
    personName: "Daniel Somerset",
    kind: "employed",
    role: "Senior barber / manager (on payroll)",
    periodFrom: null,
    periodTo: null,
    fromYear: 2021,
    toYear: 2024,
    datesEvidenced: false,
    source: STATED,
    statedOn: "2026-12-23",
  },
  {
    key: "cosmin-employed",
    barberId: 1,
    personName: "Cosmin Sustar",
    kind: "employed",
    role: "Senior barber / manager (on payroll), before becoming COO",
    periodFrom: null,
    periodTo: null,
    fromYear: null,
    toYear: null,
    datesEvidenced: false,
    source: STATED,
    statedOn: "2026-12-23",
  },
]

export type PeriodEvidence = {
  dateOfBirth: string | null
  apprenticeStartDate: string | null
  payslips: number
  wageWeeks: number
}

export function periodLabel(p: EmploymentPeriod): string {
  if (p.periodFrom || p.periodTo) return `${p.periodFrom ?? "start not recorded"} to ${p.periodTo ?? "end not recorded"}`
  if (p.fromYear || p.toYear) return `${p.fromYear ?? "?"}–${p.toYear ?? "?"} (years as stated; exact dates not recorded)`
  return "Dates not recorded"
}

/** Everything HR must still supply before NMW can be checked for this period. */
export function periodGaps(p: EmploymentPeriod, e: PeriodEvidence): string[] {
  const g: string[] = []
  if (!p.periodFrom) g.push(p.fromYear ? `exact start date (stated year ${p.fromYear})` : "start date")
  if (!p.periodTo) g.push(p.toYear ? `exact end date (stated year ${p.toYear})` : "end date")
  if (!e.dateOfBirth) g.push("date of birth")
  if (p.kind === "apprentice" && !e.apprenticeStartDate && !p.periodFrom) g.push("apprenticeship start date")
  if (p.barberId == null) g.push("personnel record in the app (no login, no site)")
  if (e.payslips === 0) g.push("payslips for the period (from accountant / payroll)")
  if (e.wageWeeks === 0) g.push("weekly hours worked for the period")
  if (e.wageWeeks === 0 && e.payslips === 0) g.push("weekly gross pay for the period")
  return g
}

/** Weeks inside the period are checkable only when dates, DOB, hours and pay all exist. */
export function periodCheckable(p: EmploymentPeriod, e: PeriodEvidence): boolean {
  return !!p.periodFrom && !!e.dateOfBirth && (e.payslips > 0 || e.wageWeeks > 0)
}

/** The six-year HMRC window, measured back from the extract date. */
export function sixYearWindowStart(today: string): string {
  const [y, m, d] = today.slice(0, 10).split("-").map(Number)
  return `${y - 6}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

/** Does a period overlap the window? Unknown dates are kept in (never silently dropped). */
export function periodInWindow(p: EmploymentPeriod, windowStart: string): boolean {
  if (p.periodTo) return p.periodTo >= windowStart
  if (p.toYear) return `${p.toYear}-12-31` >= windowStart
  return true
}
