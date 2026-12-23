// Stage 10 people system — shared domain types and date helpers.
// Pure: no database, no session. Safe to import from tests and server code.

export type ISODate = string

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/

export function isIsoDate(v: unknown): v is ISODate {
  if (typeof v !== "string" || !ISO_RE.test(v)) return false
  const d = new Date(`${v}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

export function addDays(iso: ISODate, n: number): ISODate {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000)
}

/** Every date from `from` to `to`, inclusive. */
export function eachDay(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

// --- Lifecycle -------------------------------------------------------------

export const LIFECYCLE_STATES = ["candidate", "offer", "onboarding", "active", "suspended", "leaver", "alumni"] as const
export type LifecycleState = (typeof LIFECYCLE_STATES)[number]

export type LifecycleEvent = {
  id: string
  personId: string
  /** Employment episode on the same person record. A rehire starts episode n+1. */
  episode: number
  from: LifecycleState | null
  to: LifecycleState
  effectiveDate: ISODate
  reason: string
  actorId: string
  at: string
}

// --- Effective-dated attributes ---------------------------------------------

export type EmploymentType = "employed" | "self-employed" | "sublet"
export type PayBasis = { kind: "hourly"; rate: number } | { kind: "profit-split"; pct: number }

export type AttrValues = {
  employmentType: EmploymentType
  siteId: number
  managerId: string | null
  role: string
  payBasis: PayBasis
  weeklyHours: number
}
export type AttrKey = keyof AttrValues
export const ATTR_KEYS: AttrKey[] = ["employmentType", "siteId", "managerId", "role", "payBasis", "weeklyHours"]
export const ATTR_LABEL: Record<AttrKey, string> = {
  employmentType: "Employment type",
  siteId: "Site",
  managerId: "Manager",
  role: "Role",
  payBasis: "Pay basis",
  weeklyHours: "Contracted weekly hours",
}

/** One append-only change. The value is in force from effectiveFrom until the next change for the same attribute. */
export type AttrChange = {
  [K in AttrKey]: {
    id: string
    personId: string
    attr: K
    value: AttrValues[K]
    effectiveFrom: ISODate
    reason: string
    changedBy: string
    changedAt: string
  }
}[AttrKey]

export type AuditRecord = {
  entity: string
  entityId: string
  personId: string | null
  action: string
  before: unknown
  after: unknown
  effectiveDate: ISODate | null
  reason: string | null
  actorId: string
  at: string
}

// --- People, accounts, onboarding -------------------------------------------

export type Person = {
  id: string
  name: string
  /** True only for test fixtures. Live people come from barbers + Stage 10 history. */
  synthetic: boolean
  /** App account id, if the person has a login. */
  accountId: string | null
  contact: { email: string | null; phone: string | null }
  /** HR and self only. Not held for live people, so never invented. */
  sensitive?: { niNumber: string; taxCode: string; bankLast4: string }
  dateOfBirth: ISODate | null
}

export type Account = {
  id: string
  email: string
  /** More than one person on one account = a shared account (hygiene finding). */
  personIds: string[]
  active: boolean
  suspended: boolean
  role: "hr" | "manager" | "staff"
  sessions: number
  /** Explicit extra grants. Normal manager scope is derived, never granted. */
  grantedPersonIds: string[]
}

export type OnboardingTaskKey =
  | "contract-issued"
  | "contract-signed"
  | "rtw-check"
  | "probation-start"
  | "probation-review"
  | "probation-end"

export type OnboardingTask = {
  id: string
  personId: string
  episode: number
  key: OnboardingTaskKey
  label: string
  mandatory: boolean
  ownerId: string
  dueDate: ISODate
  doneOn: ISODate | null
  outcome?: "passed" | "extended" | "failed" | null
}

export type RtwCheck = {
  personId: string
  episode: number
  type: "uk-passport" | "share-code" | "brp" | "birth-cert-ni"
  checkedOn: ISODate | null
  expiryOn: ISODate | null
  recheckOn: ISODate | null
  evidenceStatus: "verified" | "pending" | "missing"
  /** Document reference — HR only, never shown to managers. */
  documentRef: string
}

export type ActivationOverride = { personId: string; episode: number; byId: string; reason: string; at: string }

// --- Rota, absence, payslips ------------------------------------------------

export type RotaDay = { personId: string; date: ISODate; scheduledHours: number; workedHours: number; approved: boolean }

export type Absence = {
  id: string
  personId: string
  date: ISODate
  kind: "holiday" | "sick"
  hours: number
  /** Sickness reason / medical detail — HR and self only. */
  reason: string | null
}

export type Payslip = {
  id: string
  personId: string
  periodStart: ISODate
  periodEnd: ISODate
  payDate: ISODate
  instructionId: string | null
  hours: number
  gross: number
  ssp: number
  holidayPay: number
  deductions: number
  net: number
  closed?: boolean
}

export type ConfirmSide = "manager" | "individual"
export type Confirmation = { id: string; payslipId: string; side: ConfirmSide; confirmerId: string; on: ISODate }

// --- Statutory rules, instructions, referrals, ledger ------------------------

export type RuleKind = "ssp" | "nmw-apprentice" | "nmw-21plus" | "holiday"
export type RuleVersion = {
  id: string
  kind: RuleKind
  version: number
  effectiveFrom: ISODate
  values: Record<string, number>
  status: "proposed" | "approved" | "rejected"
  proposedBy: string
  proposedVia: "hr" | "watcher"
  approvedBy: string | null
  supersedes: string | null
}

export type InstructionRecord = {
  id: string
  periodStart: ISODate
  periodEnd: ISODate
  status: "draft" | "approved"
  ruleVersionIds: string[]
  contentHash: string
  idempotencyKey: string
  approvedBy: string | null
  approvedAt: string | null
  personIds: string[]
}

export type Referral = {
  id: string
  referrerId: string
  referredId: string
  amount: number
  createdOn: ISODate
  status: "pending" | "approved" | "paid" | "clawed-back" | "rejected"
  approvedBy: string | null
  paidOn: ISODate | null
  idempotencyKey: string
}

export type LedgerKind = "payroll-instruction" | "taxassist-export" | "payslip-import" | "referral-bonus" | "profit-split-posting"
export type LedgerEntry = { kind: LedgerKind; key: string; recordId: string; at: string }

export type Site = { id: number; name: string }

export type PeopleData = {
  sites: Site[]
  people: Person[]
  accounts: Account[]
  lifecycle: LifecycleEvent[]
  changes: AttrChange[]
  onboarding: OnboardingTask[]
  rtw: RtwCheck[]
  overrides: ActivationOverride[]
  rota: RotaDay[]
  absences: Absence[]
  payslips: Payslip[]
  confirmations: Confirmation[]
  rules: RuleVersion[]
  instructions: InstructionRecord[]
  referrals: Referral[]
  ledger: LedgerEntry[]
  /** Display names for ids with no person record (e.g. an owner manager without a barber row). */
  directory?: Record<string, string>
}

/** The person looking. Resolved server-side from the session. */
export type Viewer = { personId: string; isHr: boolean; accountSuspended?: boolean }
