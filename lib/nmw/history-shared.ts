/**
 * Historical employment / apprenticeship periods — pure, client-safe.
 *
 * Some people who must be in the HMRC extract were employed or apprentices
 * before the app existed. Their periods are recorded here as stated, with every
 * missing input named as a gap for HR to complete from accountant / payroll
 * records. Nothing is estimated.
 *
 * The apprentice population is NOT a fixed name list: `apprenticePopulation`
 * includes anyone whose record shows an apprenticeship (flag, start date, audit
 * history or a stated period). It may still be incomplete until HR's payroll
 * check closes — the definitive list sits in payroll history.
 */

/** "self-employed" and "officer" periods are recorded for context; NMW does not apply. */
export type PeriodKind = "employed" | "apprentice" | "self-employed" | "officer"

export type PeriodStatus = "current" | "closed" | "unknown"

export type EmploymentPeriod = {
  key: string
  /** Live barbers row, or null when the person has no record in the app. */
  barberId: number | null
  personName: string
  kind: PeriodKind
  role: string
  /** Exact dates when evidenced; otherwise null with the stated month/year kept. */
  periodFrom: string | null
  periodTo: string | null
  fromYear: number | null
  toYear: number | null
  /** "YYYY-MM" when only the month is stated. */
  fromMonth: string | null
  toMonth: string | null
  status: PeriodStatus
  datesEvidenced: boolean
  source: string
  statedOn: string
  note?: string
}

export function nmwApplies(kind: PeriodKind): boolean {
  return kind === "employed" || kind === "apprentice"
}

const STATED = "Stated by Martin Wallis-Keyworth (CEO), 23 Dec 2026"
const CORRECTED = "Stated by Martin Wallis-Keyworth (CEO), 23 Dec 2026 (correction)"

const base = {
  periodFrom: null,
  periodTo: null,
  fromYear: null,
  toYear: null,
  fromMonth: null,
  toMonth: null,
  datesEvidenced: false,
  statedOn: "2026-12-23",
} as const

export const STATED_PERIODS: EmploymentPeriod[] = [
  {
    ...base,
    key: "luke-apprentice",
    barberId: 4,
    personName: "Luke Dilly",
    kind: "apprentice",
    role: "Apprentice barber",
    status: "closed",
    source: CORRECTED,
    note: "Apprentice first; NMW record covers this period only.",
  },
  {
    ...base,
    key: "luke-self-employed",
    barberId: 4,
    personName: "Luke Dilly",
    kind: "self-employed",
    role: "Self-employed barber",
    status: "current",
    source: CORRECTED,
    note: "Moved to self-employed after the apprenticeship. NMW does not apply to this period.",
  },
  {
    ...base,
    key: "ravi-apprentice",
    barberId: 3,
    personName: "Ravi Bhachoo",
    kind: "apprentice",
    role: "Apprentice barber",
    status: "closed",
    source: CORRECTED,
    note: "Apprentice first; NMW record covers this period only.",
  },
  {
    ...base,
    key: "ravi-self-employed",
    barberId: 3,
    personName: "Ravi Bhachoo",
    kind: "self-employed",
    role: "Self-employed barber",
    status: "current",
    source: CORRECTED,
    note: "Moved to self-employed after the apprenticeship. NMW does not apply to this period.",
  },
  {
    ...base,
    key: "tom-woods-apprentice",
    barberId: null,
    personName: "Tom Woods",
    kind: "apprentice",
    role: "Apprentice barber",
    status: "unknown",
    source: CORRECTED,
    note: "Not on the system. Shell record from Martin's statement; every date and pay figure is a gap.",
  },
  {
    ...base,
    key: "daniel-somerset-employed",
    barberId: null,
    personName: "Daniel Somerset",
    kind: "employed",
    role: "Senior barber / manager (on payroll)",
    fromYear: 2021,
    toYear: 2024,
    status: "closed",
    source: CORRECTED,
    note: "Left the business (alumni). Employed period closed.",
  },
  {
    ...base,
    key: "cosmin-employed",
    barberId: 1,
    personName: "Cosmin Sustar",
    kind: "employed",
    role: "Senior barber / manager (on payroll)",
    toYear: 2025,
    toMonth: "2025-07",
    status: "closed",
    source: CORRECTED,
    note: "Employed NMW-checked period runs up to July 2025.",
  },
  {
    ...base,
    key: "cosmin-coo",
    barberId: 1,
    personName: "Cosmin Sustar",
    kind: "officer",
    role: "COO",
    fromYear: 2025,
    fromMonth: "2025-07",
    status: "current",
    source: CORRECTED,
    note: "COO from July 2025. Not part of the NMW-checked period.",
  },
]

export type PeriodEvidence = {
  dateOfBirth: string | null
  apprenticeStartDate: string | null
  payslips: number
  wageWeeks: number
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number)
  return `${MONTHS[m - 1]} ${y}`
}

export function periodLabel(p: EmploymentPeriod): string {
  const from = p.periodFrom ?? (p.fromMonth ? monthLabel(p.fromMonth) : p.fromYear ? String(p.fromYear) : null)
  const to = p.periodTo ?? (p.toMonth ? monthLabel(p.toMonth) : p.toYear ? String(p.toYear) : null)
  const end = to ?? (p.status === "current" ? "present" : "end not recorded")
  if (!from && !to) return p.status === "current" ? "Current; start not recorded" : "Dates not recorded"
  const exact = !!p.periodFrom && (!!p.periodTo || p.status === "current")
  return `${from ?? "start not recorded"} to ${end}${exact ? "" : " (as stated; exact dates not recorded)"}`
}

/** Everything HR must still supply before NMW can be checked for this period. */
export function periodGaps(p: EmploymentPeriod, e: PeriodEvidence): string[] {
  if (!nmwApplies(p.kind)) {
    return p.periodFrom || p.status !== "current" ? [] : ["date the move took effect"]
  }
  const g: string[] = []
  if (!p.periodFrom) g.push(p.fromMonth ? `exact start date (stated ${monthLabel(p.fromMonth)})` : p.fromYear ? `exact start date (stated year ${p.fromYear})` : "start date")
  if (!p.periodTo && p.status !== "current") {
    g.push(p.toMonth ? `exact end date (stated ${monthLabel(p.toMonth)})` : p.toYear ? `exact end date (stated year ${p.toYear})` : "end date")
  }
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
  return nmwApplies(p.kind) && !!p.periodFrom && !!e.dateOfBirth && (e.payslips > 0 || e.wageWeeks > 0)
}

/** The six-year HMRC window, measured back from the extract date. */
export function sixYearWindowStart(today: string): string {
  const [y, m, d] = today.slice(0, 10).split("-").map(Number)
  return `${y - 6}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

/** Does a period overlap the window? Unknown dates are kept in (never silently dropped). */
export function periodInWindow(p: EmploymentPeriod, windowStart: string): boolean {
  if (p.status === "current") return true
  if (p.periodTo) return p.periodTo >= windowStart
  if (p.toMonth) return `${p.toMonth}-31` >= windowStart
  if (p.toYear) return `${p.toYear}-12-31` >= windowStart
  return true
}

// ---------------------------------------------------------------------------
// Apprentice population — evidence-based, never a fixed list
// ---------------------------------------------------------------------------

export type BarberApprenticeFacts = {
  id: number
  name: string
  isApprentice: boolean
  apprenticeStartDate: string | null
  /** Audit history shows the person was ever flagged apprentice / role Apprentice. */
  auditShowsApprentice: boolean
}

export type ApprenticeEvidenceKind = "apprentice-flag" | "apprentice-start-date" | "audit-history" | "stated-period"

export type ApprenticeRecord = {
  key: string
  barberId: number | null
  personName: string
  evidence: ApprenticeEvidenceKind[]
  onSystem: boolean
}

/** True when an audit `detail` shows `is_apprentice` was true or the role was Apprentice. */
export function auditDetailShowsApprentice(detail: unknown): boolean {
  if (!detail || typeof detail !== "object") return false
  const changes = (detail as { changes?: Record<string, { from?: unknown; to?: unknown }> }).changes
  if (!changes) return false
  const flag = changes.is_apprentice ?? changes.isApprentice
  if (flag && (flag.from === true || flag.to === true)) return true
  const role = changes.role
  return !!role && [role.from, role.to].some((v) => typeof v === "string" && /apprentice/i.test(v))
}

/**
 * Everyone whose record shows an apprenticeship. Stated periods add people with
 * no flag (or no record at all). Sorted by name; one row per person.
 */
export function apprenticePopulation(barbers: BarberApprenticeFacts[], stated: EmploymentPeriod[] = STATED_PERIODS): ApprenticeRecord[] {
  const byKey = new Map<string, ApprenticeRecord>()
  const add = (key: string, barberId: number | null, personName: string, ev: ApprenticeEvidenceKind) => {
    const r = byKey.get(key) ?? { key, barberId, personName, evidence: [], onSystem: barberId != null }
    if (!r.evidence.includes(ev)) r.evidence.push(ev)
    byKey.set(key, r)
  }
  for (const b of barbers) {
    const key = `b${b.id}`
    if (b.isApprentice) add(key, b.id, b.name, "apprentice-flag")
    if (b.apprenticeStartDate) add(key, b.id, b.name, "apprentice-start-date")
    if (b.auditShowsApprentice) add(key, b.id, b.name, "audit-history")
  }
  for (const p of stated) {
    if (p.kind !== "apprentice") continue
    const key = p.barberId != null ? `b${p.barberId}` : `stated:${p.key}`
    const name = p.barberId != null ? (barbers.find((b) => b.id === p.barberId)?.name ?? p.personName) : p.personName
    add(key, p.barberId, p.barberId != null && name.split(" ").length < 2 ? p.personName : name, "stated-period")
  }
  return [...byKey.values()].sort((a, b) => a.personName.localeCompare(b.personName))
}

export const POPULATION_CAVEAT =
  "The apprentice population may be incomplete until HR's payroll check closes: the definitive list sits in payroll / accountant history, not in the app."

export const APPRENTICE_AUDIT_ACTION = {
  key: "nmw-apprentice-population-check",
  title: "Identify every LTZ apprentice from the last 6 years from payroll/accountant records and confirm each has an NMW record",
  functionArea: "HR",
  owners: ["luke", "cosmin"] as const,
  dueDate: "2027-01-09",
  priority: "High",
  entryType: "Action",
  source: "Martin instruction 23 Dec 2026 (HMRC NMW extract)",
  description:
    "The HMRC NMW extract includes anyone whose app record shows an apprenticeship, plus people Martin has stated. Martin is unsure of every apprentice there has been, so the definitive list must come from payroll / accountant records. For each apprentice found: make sure they have a record in the app, then supply dates, date of birth, hours and gross pay so their weeks can be checked. Escalation goes to Cosmin (COO) only.",
  checklist: [
    "Pull the payroll / accountant list of everyone paid as an apprentice since Dec 2020",
    "Compare it with the apprentices in the NMW extract",
    "Add a record for anyone missing (no login needed)",
    "For each apprentice: start and end dates, date of birth, weekly hours and gross pay",
    "Confirm each apprentice now has an NMW record in the extract",
  ],
}
