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
/** "apprentice-or-employed": on Martin's list, but which of the two was not stated. */
/** "not-recorded": a stretch between two stated periods that neither the statement nor the record covers. */
export type PeriodKind =
  | "employed"
  | "apprentice"
  | "apprentice-or-employed"
  | "self-employed"
  | "officer"
  | "not-recorded"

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
  return kind === "employed" || kind === "apprentice" || kind === "apprentice-or-employed"
}

const CORRECTED = "Stated by Martin Wallis-Keyworth (CEO), 23 Dec 2026 (correction)"
const LISTED = "Apprentice/employed list from Martin Wallis-Keyworth (CEO), 23 Dec 2026"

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
    fromYear: 2019,
    status: "closed",
    source: LISTED,
    note: "Listed by Martin as 2019 to (end date unknown). Apprentice first; NMW record covers this period only.",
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
    fromYear: 2021,
    status: "closed",
    source: CORRECTED,
    note: "Apprentice from 2021 (corrected by Martin 23 Dec 2026; earlier list said 2020). End date unknown. Apprentice first; NMW record covers this period only.",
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
    personName: "Tom Wood",
    kind: "apprentice",
    role: "Apprentice barber",
    status: "unknown",
    source: LISTED,
    note: "Not on the system. Shell record from Martin's statement; every date and pay figure is a gap. Earlier statement spelt the surname \"Woods\"; spelling to confirm from payroll.",
  },
  {
    ...base,
    key: "martin-listed",
    barberId: 14,
    personName: "Martin Wallis-Keyworth",
    kind: "apprentice-or-employed",
    role: "Not stated",
    fromYear: 2017,
    status: "current",
    source: LISTED,
    note: "Listed by Martin as 2017 to date.",
  },
  {
    ...base,
    key: "brodie-best-listed",
    barberId: null,
    personName: "Brodie Best",
    kind: "apprentice-or-employed",
    role: "Not stated",
    fromYear: 2017,
    toYear: 2018,
    status: "closed",
    source: LISTED,
    note: "Not on the system. Shell record from Martin's list (2017 to 2018); every exact date and pay figure is a gap.",
  },
  {
    ...base,
    key: "archie-listed",
    barberId: null,
    personName: "Archie (surname not recorded)",
    kind: "apprentice-or-employed",
    role: "Not stated",
    status: "unknown",
    source: LISTED,
    note: "Not on the system. Shell record from Martin's list; surname, dates and pay figures are all gaps.",
  },
  {
    ...base,
    key: "leighton-listed",
    barberId: 21,
    personName: "Leighton Beaumont Linnett",
    kind: "apprentice",
    role: "Apprentice barber",
    status: "unknown",
    source: LISTED,
    note: "On the system as an apprentice; dates unknown.",
  },
  {
    ...base,
    key: "finlay-listed",
    barberId: 19,
    personName: "Finlay Wattam",
    kind: "apprentice",
    role: "Apprentice barber",
    status: "unknown",
    source: LISTED,
    note: "On the system as an apprentice; dates unknown.",
  },
  {
    ...base,
    key: "jake-current",
    barberId: 17,
    personName: "Jake Wright",
    kind: "apprentice",
    role: "Apprentice barber",
    periodFrom: "2026-10-26",
    status: "current",
    datesEvidenced: true,
    source: "App record (apprentice start date); listed by Martin 23 Dec 2026 as the current apprentice",
    note: "Wage records show paid days from 20 Oct 2026, before this start date. HR to confirm which date is right.",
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
    toYear: 2022,
    toMonth: "2022-02",
    status: "closed",
    source: CORRECTED,
    note: "On payroll (employed) up to February 2022 — Martin's correction 23 Dec 2026 (previously recorded as July 2025, which is when he became COO). The NMW-checked period ends Feb 2022.",
  },
  {
    ...base,
    key: "cosmin-not-recorded",
    barberId: 1,
    personName: "Cosmin Sustar",
    kind: "not-recorded",
    role: "Not recorded",
    fromYear: 2022,
    fromMonth: "2022-03",
    toYear: 2025,
    toMonth: "2025-06",
    status: "unknown",
    source: CORRECTED,
    note: "Between the end of payroll (Feb 2022) and COO (Jul 2025). Neither Martin's statement nor Cosmin's record in the app says what his status was here; nothing has been assumed.",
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
  if (p.kind === "not-recorded") {
    return ["status for this period (employed, self-employed, officer or not working) — not on the record"]
  }
  if (!nmwApplies(p.kind)) {
    return p.periodFrom || p.status !== "current" ? [] : ["date the move took effect"]
  }
  const g: string[] = []
  if (p.kind === "apprentice-or-employed") g.push("whether apprentice or employed (sets the NMW rate)")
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
    if (!nmwApplies(p.kind)) continue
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
  /** Title before Martin widened the action on 23 Dec 2026; used to find the existing row. */
  previousTitle: "Identify every LTZ apprentice from the last 6 years from payroll/accountant records and confirm each has an NMW record",
  title:
    "Complete the 6-year apprentice/employed list — add every person, even short stays, and fill in all missing start/end dates from payroll records",
  functionArea: "HR",
  /** First is the lead owner; all four leaders own it. */
  owners: ["luke", "cosmin", "mario", "ravi"] as const,
  accountable: ["luke", "cosmin"] as const,
  /** Martin moved this from 9 Jan to 1 Jan 2027 on 23 Dec 2026. */
  dueDate: "2027-01-01",
  priority: "High",
  entryType: "Action",
  source: "Martin instruction 23 Dec 2026 (HMRC NMW extract; widened to all leaders)",
  description:
    "Martin instructs ALL leaders (Cosmin, Luke, Mario, Ravi) to add to the apprentice/employed list and fill in the missing dates — including anyone who started and left quickly. Everyone who was ever employed or an apprentice belongs on the list. Luke and Cosmin are accountable for closing this action. The definitive list comes from payroll / accountant records. For each person: make sure they have a record in the app, then supply start and end dates, whether apprentice or employed, date of birth, hours and gross pay so their weeks can be checked. The HMRC extract carries a completeness note until this action is closed. Escalation goes to Cosmin (COO) only.",
  checklist: [
    "Every leader: add anyone you know was employed or an apprentice, even for a short stay",
    "Pull the payroll / accountant list of everyone paid since Dec 2020",
    "Compare it with the apprentice/employed list in the NMW extract",
    "Add a record for anyone missing (no login needed)",
    "For each person: start and end dates, apprentice or employed, date of birth, weekly hours and gross pay",
    "Luke + Cosmin: confirm the list is complete and close this action",
  ],
}

/** Shown on the screen and in the extract until the action above is closed. */
export function completenessNote(action: { id: number; status: string } | null): string | null {
  if (action && /^(closed|done|complete)/i.test(action.status)) return null
  const ref = action ? `HR action #${action.id}` : "the HR payroll check"
  return `COMPLETENESS NOTE: this apprentice/employed list may be incomplete. Leaders are still adding people and missing start/end dates from payroll records (${ref}, due 1 Jan 2027, Luke + Cosmin accountable). Treat the population as provisional until that action is closed.`
}
