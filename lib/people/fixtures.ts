// Stage 10 synthetic fixtures. NOT real people. Used by the preview (the
// Stage 10 tables don't exist in production yet) and by the tests. The
// "Leland pattern" person reproduces Leland Procter's real history shape —
// employed apprentice at Soresby managed by Cosmin, then self-employed at
// F.AF Cavendish under Rossco, then suspended — without touching his record.

import { buildChecklist } from "./onboarding-shared"
import { addDays, type Account, type AttrChange, type AttrKey, type AttrValues, type ISODate, type LifecycleEvent, type LifecycleState, type OnboardingTask, type PeopleData, type Payslip, type Person, type RotaDay, type Viewer } from "./types"

export const FIXTURE_TODAY: ISODate = "2026-12-17"
export const DEMO_PERIOD = { start: "2026-12-06", end: "2026-12-12", payDate: "2026-12-15", label: "w/e 12 Dec 2026" } as const

export const SITES = [
  { id: 1, name: "Soresby (synthetic)" },
  { id: 2, name: "F.AF Cavendish (synthetic)" },
  { id: 3, name: "Woodseats (synthetic)" },
]

const HR = "P-MARTIN"

function person(id: string, name: string, accountId: string | null, dob = "2000-01-01"): Person {
  const n = id.replace(/\D/g, "").padStart(2, "0") || "00"
  return {
    id,
    name: `${name} (synthetic)`,
    synthetic: true,
    accountId,
    contact: { email: `${id.toLowerCase()}@example.test`, phone: "07700 900000" },
    sensitive: { niNumber: `QQ 12 34 ${n} C`, taxCode: "1257L", bankLast4: "0000" },
    dateOfBirth: dob,
  }
}

let seq = 0
const lifecycle: LifecycleEvent[] = []
function path(personId: string, steps: [LifecycleState, ISODate, string][], episode = 1, startFrom: LifecycleState | null = null) {
  let from = startFrom
  for (const [to, date, reason] of steps) {
    lifecycle.push({ id: `L${++seq}`, personId, episode, from, to, effectiveDate: date, reason, actorId: HR, at: `${date}T09:00:00Z` })
    from = to
  }
}

const changes: AttrChange[] = []
function set<K extends AttrKey>(personId: string, attr: K, value: AttrValues[K], from: ISODate, reason: string, by = HR) {
  changes.push({ id: `C${++seq}`, personId, attr, value, effectiveFrom: from, reason, changedBy: by, changedAt: `${from}T09:00:00Z` } as AttrChange)
}
function start(personId: string, from: ISODate, v: AttrValues) {
  for (const k of Object.keys(v) as AttrKey[]) set(personId, k, v[k] as never, from, "Starting terms")
}

const people: Person[] = [
  person("P-MARTIN", "Martin", "acc-martin"),
  person("P-COSMIN", "Cosmin", "acc-cosmin"),
  person("P-LUKE", "Luke", "acc-luke"),
  person("P-ROSSCO", "Rossco", "acc-rossco"),
  person("P-LELAND", "Leland pattern", "acc-leland", "2007-03-02"),
  person("P-AVA", "Ava", "acc-ava", "2008-05-11"),
  person("P-BEN", "Ben", "acc-ben", "1996-08-20"),
  person("P-HANA", "Hana", "acc-hana", "1994-02-14"),
  person("P-CARA", "Cara", null, "2008-11-30"),
  person("P-DAN", "Dan", null),
  person("P-EVE", "Eve", null),
  person("P-FINN", "Finn", "acc-finn", "1999-07-07"),
  person("P-GUS", "Gus", null, "1990-04-04"),
  person("P-IVY", "Ivy", "acc-ivy"),
]

// Leadership: directors, outside payroll in this fixture.
for (const [id, site, mgr, role] of [
  ["P-MARTIN", 1, null, "Director / HR"],
  ["P-COSMIN", 1, null, "COO / HR"],
  ["P-LUKE", 3, "P-COSMIN", "HR lead"],
  ["P-ROSSCO", 2, "P-COSMIN", "Site manager"],
] as const) {
  path(id, [["candidate", "2020-01-01", "Founding team"], ["offer", "2020-01-01", "Founding team"], ["onboarding", "2020-01-01", "Founding team"], ["active", "2020-01-01", "Founding team"]])
  start(id, "2020-01-01", { employmentType: "self-employed", siteId: site, managerId: mgr, role, payBasis: { kind: "profit-split", pct: 50 }, weeklyHours: 40 })
}

// Leland pattern — site, manager, role and pay basis each change on a different date.
path("P-LELAND", [
  ["candidate", "2025-08-15", "Applied for apprenticeship"],
  ["offer", "2025-08-20", "Apprenticeship offered"],
  ["onboarding", "2025-09-01", "Offer accepted"],
  ["active", "2025-09-08", "Started as employed apprentice"],
  ["suspended", "2026-09-15", "Access suspended pending review"],
])
start("P-LELAND", "2025-09-08", { employmentType: "employed", siteId: 1, managerId: "P-COSMIN", role: "Apprentice", payBasis: { kind: "hourly", rate: 7.55 }, weeklyHours: 32 })
set("P-LELAND", "payBasis", { kind: "hourly", rate: 8.0 }, "2026-04-01", "Apprentice minimum wage rise April 2026")
set("P-LELAND", "role", "Barber", "2026-06-28", "Completed apprenticeship")
set("P-LELAND", "employmentType", "self-employed", "2026-07-05", "Moved to self-employed chair")
set("P-LELAND", "payBasis", { kind: "profit-split", pct: 40 }, "2026-07-05", "Self-employed profit split")
set("P-LELAND", "siteId", 2, "2026-07-12", "Moved to F.AF Cavendish")
set("P-LELAND", "managerId", "P-ROSSCO", "2026-07-19", "Rossco manages Cavendish chairs")

path("P-AVA", [
  ["candidate", "2026-06-01", "Referred by Rossco"],
  ["offer", "2026-06-10", "Apprenticeship offered"],
  ["onboarding", "2026-06-20", "Offer accepted"],
  ["active", "2026-07-01", "Started"],
])
start("P-AVA", "2026-07-01", { employmentType: "employed", siteId: 1, managerId: "P-COSMIN", role: "Apprentice", payBasis: { kind: "hourly", rate: 8.0 }, weeklyHours: 32 })

path("P-BEN", [["candidate", "2024-12-01", "Applied"], ["offer", "2024-12-10", "Offered"], ["onboarding", "2024-12-20", "Accepted"], ["active", "2025-01-06", "Started"]])
start("P-BEN", "2025-01-06", { employmentType: "employed", siteId: 3, managerId: "P-LUKE", role: "Barber", payBasis: { kind: "hourly", rate: 12.71 }, weeklyHours: 40 })
set("P-BEN", "employmentType", "self-employed", "2026-12-09", "Moved to self-employed chair mid-week")
set("P-BEN", "payBasis", { kind: "profit-split", pct: 45 }, "2026-12-09", "Self-employed profit split")

path("P-HANA", [["candidate", "2025-04-01", "Applied"], ["offer", "2025-04-10", "Offered"], ["onboarding", "2025-04-20", "Accepted"], ["active", "2025-05-01", "Started"]])
start("P-HANA", "2025-05-01", { employmentType: "employed", siteId: 3, managerId: "P-ROSSCO", role: "Barber", payBasis: { kind: "hourly", rate: 12.71 }, weeklyHours: 40 })
set("P-HANA", "managerId", "P-COSMIN", "2026-12-01", "Transferred to Cosmin")

path("P-CARA", [["candidate", "2026-11-20", "Applied"], ["offer", "2026-11-28", "Offered"], ["onboarding", "2026-12-07", "Accepted"]])
start("P-CARA", "2026-12-07", { employmentType: "employed", siteId: 2, managerId: "P-ROSSCO", role: "Apprentice", payBasis: { kind: "hourly", rate: 8.0 }, weeklyHours: 32 })

path("P-DAN", [["candidate", "2026-12-10", "Walk-in enquiry"]])
path("P-EVE", [["candidate", "2026-12-01", "Applied"], ["offer", "2026-12-12", "Offer sent"]])

path("P-FINN", [["candidate", "2026-03-01", "Applied"], ["offer", "2026-03-05", "Offered"], ["onboarding", "2026-03-10", "Accepted"], ["active", "2026-03-16", "Started"], ["leaver", "2026-11-30", "Resigned"]])
start("P-FINN", "2026-03-16", { employmentType: "employed", siteId: 2, managerId: "P-ROSSCO", role: "Barber", payBasis: { kind: "hourly", rate: 12.71 }, weeklyHours: 40 })

// Gus: rehire = a second episode on the same person record.
path("P-GUS", [["candidate", "2024-01-05", "Applied"], ["offer", "2024-01-10", "Offered"], ["onboarding", "2024-01-15", "Accepted"], ["active", "2024-02-01", "Started"], ["leaver", "2025-06-30", "Moved away"], ["alumni", "2025-07-31", "Left on good terms"]])
path("P-GUS", [["onboarding", "2026-12-01", "Rehired — referred by Ava"]], 2, "alumni")
start("P-GUS", "2024-02-01", { employmentType: "employed", siteId: 1, managerId: "P-COSMIN", role: "Barber", payBasis: { kind: "hourly", rate: 11.44 }, weeklyHours: 40 })
set("P-GUS", "payBasis", { kind: "hourly", rate: 12.71 }, "2026-12-14", "Rehire rate")

path("P-IVY", [["candidate", "2023-01-02", "Applied"], ["offer", "2023-01-05", "Offered"], ["onboarding", "2023-01-09", "Accepted"], ["active", "2023-01-16", "Started"], ["leaver", "2025-03-31", "Left"], ["alumni", "2025-04-30", "Alumni"]])
start("P-IVY", "2023-01-16", { employmentType: "employed", siteId: 3, managerId: "P-LUKE", role: "Barber", payBasis: { kind: "hourly", rate: 10.42 }, weeklyHours: 30 })

// --- Onboarding + RTW ------------------------------------------------------------

function doneChecklist(personId: string, episode: number, startDate: ISODate, managerId: string, probation: ISODate | null): OnboardingTask[] {
  return buildChecklist(personId, episode, startDate, { hrId: HR, managerId }).map((t) => {
    if (t.key === "probation-review" || t.key === "probation-end")
      return probation ? { ...t, doneOn: probation, outcome: t.key === "probation-review" ? "passed" : null } : t
    return { ...t, doneOn: t.dueDate }
  })
}

const onboarding: OnboardingTask[] = [
  ...doneChecklist("P-LELAND", 1, "2025-09-08", "P-COSMIN", "2025-12-08"),
  ...doneChecklist("P-AVA", 1, "2026-07-01", "P-COSMIN", "2026-09-29"),
  ...doneChecklist("P-HANA", 1, "2025-05-01", "P-ROSSCO", "2025-07-30"),
  ...doneChecklist("P-BEN", 1, "2025-01-06", "P-LUKE", "2025-04-06"),
  ...doneChecklist("P-FINN", 1, "2026-03-16", "P-ROSSCO", null).map((t) => (t.key.startsWith("probation-r") || t.key === "probation-end" ? t : t)),
  ...doneChecklist("P-GUS", 1, "2024-02-01", "P-COSMIN", "2024-05-01"),
  // Gus episode 2: mandatory items done, probation ahead.
  ...buildChecklist("P-GUS", 2, "2026-12-14", { hrId: HR, managerId: "P-COSMIN" }).map((t) => (t.mandatory ? { ...t, doneOn: "2026-12-05" } : t)),
  // Cara: contract issued only. Signed + RTW outstanding → activation blocked.
  ...buildChecklist("P-CARA", 1, "2026-12-21", { hrId: HR, managerId: "P-ROSSCO" }).map((t) => (t.key === "contract-issued" ? { ...t, doneOn: "2026-12-08" } : t)),
]

const rtw: PeopleData["rtw"] = [
  { personId: "P-LELAND", episode: 1, type: "uk-passport", checkedOn: "2025-09-01", expiryOn: null, recheckOn: null, evidenceStatus: "verified", documentRef: "SYN-DOC-LEL-001" },
  { personId: "P-AVA", episode: 1, type: "share-code", checkedOn: "2026-06-25", expiryOn: "2027-01-10", recheckOn: "2027-01-03", evidenceStatus: "verified", documentRef: "SYN-DOC-AVA-001" },
  { personId: "P-HANA", episode: 1, type: "uk-passport", checkedOn: "2025-04-25", expiryOn: null, recheckOn: null, evidenceStatus: "verified", documentRef: "SYN-DOC-HAN-001" },
  { personId: "P-BEN", episode: 1, type: "birth-cert-ni", checkedOn: "2024-12-30", expiryOn: null, recheckOn: null, evidenceStatus: "verified", documentRef: "SYN-DOC-BEN-001" },
  { personId: "P-GUS", episode: 2, type: "uk-passport", checkedOn: "2026-12-05", expiryOn: null, recheckOn: null, evidenceStatus: "verified", documentRef: "SYN-DOC-GUS-002" },
  { personId: "P-CARA", episode: 1, type: "share-code", checkedOn: null, expiryOn: null, recheckOn: null, evidenceStatus: "pending", documentRef: "SYN-DOC-CAR-001" },
]

// --- Rota + absence for the demo period (Sun 6 – Sat 12 Dec 2026) -----------------

const rota: RotaDay[] = []
const day = (personId: string, date: ISODate, scheduled: number, worked = scheduled, approved = true) =>
  rota.push({ personId, date, scheduledHours: scheduled, workedHours: worked, approved })

// Ava: Mon worked, Tue holiday, Thu sick, Sat worked.
day("P-AVA", "2026-12-07", 8)
day("P-AVA", "2026-12-08", 8, 0)
day("P-AVA", "2026-12-10", 8, 0)
day("P-AVA", "2026-12-12", 8)
// Hana: Mon–Fri.
for (const d of ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]) day("P-HANA", d, 8)
// Ben: Mon–Sat; employed only Mon–Tue, self-employed from Wed.
for (const d of ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"]) day("P-BEN", d, 8, d === "2026-12-10" ? 0 : 8)

const absences: PeopleData["absences"] = [
  { id: "A1", personId: "P-AVA", date: "2026-12-08", kind: "holiday", hours: 8, reason: null },
  { id: "A2", personId: "P-AVA", date: "2026-12-10", kind: "sick", hours: 8, reason: "Migraine (synthetic)" },
  // Ben is sick on a self-employed day: no SSP may result.
  { id: "A3", personId: "P-BEN", date: "2026-12-10", kind: "sick", hours: 8, reason: "Back pain (synthetic)" },
]

// --- Payslips ------------------------------------------------------------------------

const payslips: Payslip[] = []
const slip = (p: Omit<Payslip, "id" | "periodStart" | "payDate" | "instructionId"> & { instructionId?: string | null }) =>
  payslips.push({ id: `PS-${p.personId.slice(2)}-${p.periodEnd}`, periodStart: addDays(p.periodEnd, -6), payDate: addDays(p.periodEnd, 3), instructionId: p.instructionId ?? null, ...p })

// Leland pattern: 21 weekly payslips in his employed period (w/e 14 Feb – 4 Jul 2026).
for (let i = 0; i < 21; i++) {
  const end = addDays("2026-02-14", i * 7)
  const rate = end >= "2026-04-01" ? 8.0 : 7.55
  const gross = Math.round(32 * rate * 100) / 100
  slip({ personId: "P-LELAND", periodEnd: end, hours: 32, gross, ssp: 0, holidayPay: 0, deductions: 0, net: gross })
}
// Ava: 8 prior weeks (for average weekly earnings) + the w/e 5 Dec approved period.
for (let i = 0; i < 9; i++) {
  const end = addDays("2026-10-10", i * 7)
  slip({ personId: "P-AVA", periodEnd: end, hours: 32, gross: 256, ssp: 0, holidayPay: 0, deductions: 0, net: 256, closed: end < "2026-12-05", instructionId: end === "2026-12-05" ? "PI-2026-12-05" : null })
}
// Demo period returns. Ava's gross is £12 over the instruction (unexplained) → blocked.
slip({ personId: "P-AVA", periodEnd: DEMO_PERIOD.end, hours: 16, gross: 234.81, ssp: 30.81, holidayPay: 64, deductions: 0, net: 234.81, instructionId: "PI-2026-12-12" })
slip({ personId: "P-HANA", periodEnd: DEMO_PERIOD.end, hours: 40, gross: 508.4, ssp: 0, holidayPay: 0, deductions: 48.2, net: 460.2, instructionId: "PI-2026-12-12" })
slip({ personId: "P-BEN", periodEnd: DEMO_PERIOD.end, hours: 16, gross: 203.36, ssp: 0, holidayPay: 0, deductions: 0, net: 203.36, instructionId: "PI-2026-12-12" })
// Hana's previous week — Rossco was her manager then.
slip({ personId: "P-HANA", periodEnd: "2026-11-28", hours: 40, gross: 508.4, ssp: 0, holidayPay: 0, deductions: 48.2, net: 460.2 })

const confirmations: PeopleData["confirmations"] = [
  { id: "CF1", payslipId: `PS-HANA-${DEMO_PERIOD.end}`, side: "individual", confirmerId: "P-HANA", on: "2026-12-15" },
  { id: "CF2", payslipId: `PS-BEN-${DEMO_PERIOD.end}`, side: "individual", confirmerId: "P-BEN", on: "2026-12-15" },
  { id: "CF3", payslipId: `PS-BEN-${DEMO_PERIOD.end}`, side: "manager", confirmerId: "P-LUKE", on: "2026-12-16" },
]

// --- Rules, instructions, referrals, ledger --------------------------------------------

const rules: PeopleData["rules"] = [
  { id: "ssp-v1", kind: "ssp", version: 1, effectiveFrom: "2025-04-06", values: { weeklyRate: 118.75, waitingDays: 3, lowerOf80pct: 0 }, status: "approved", proposedBy: HR, proposedVia: "hr", approvedBy: HR, supersedes: null },
  { id: "ssp-v2", kind: "ssp", version: 2, effectiveFrom: "2026-04-06", values: { weeklyRate: 123.25, waitingDays: 0, lowerOf80pct: 1 }, status: "approved", proposedBy: HR, proposedVia: "hr", approvedBy: HR, supersedes: "ssp-v1" },
  { id: "ssp-v3", kind: "ssp", version: 3, effectiveFrom: "2027-04-06", values: { weeklyRate: 126.0, waitingDays: 0, lowerOf80pct: 1 }, status: "proposed", proposedBy: "rules-watcher", proposedVia: "watcher", approvedBy: null, supersedes: "ssp-v2" },
  { id: "nmw-apprentice-v1", kind: "nmw-apprentice", version: 1, effectiveFrom: "2025-04-01", values: { hourly: 7.55 }, status: "approved", proposedBy: HR, proposedVia: "hr", approvedBy: HR, supersedes: null },
  { id: "nmw-apprentice-v2", kind: "nmw-apprentice", version: 2, effectiveFrom: "2026-04-01", values: { hourly: 8.0 }, status: "approved", proposedBy: HR, proposedVia: "hr", approvedBy: HR, supersedes: "nmw-apprentice-v1" },
  { id: "nmw-21plus-v1", kind: "nmw-21plus", version: 1, effectiveFrom: "2025-04-01", values: { hourly: 12.21 }, status: "approved", proposedBy: HR, proposedVia: "hr", approvedBy: HR, supersedes: null },
  { id: "nmw-21plus-v2", kind: "nmw-21plus", version: 2, effectiveFrom: "2026-04-01", values: { hourly: 12.71 }, status: "approved", proposedBy: HR, proposedVia: "hr", approvedBy: HR, supersedes: "nmw-21plus-v1" },
  { id: "holiday-v1", kind: "holiday", version: 1, effectiveFrom: "2020-01-01", values: { weeks: 5.6 }, status: "approved", proposedBy: HR, proposedVia: "hr", approvedBy: HR, supersedes: null },
]

const instructions: PeopleData["instructions"] = [
  {
    id: "PI-2026-12-05",
    periodStart: "2026-11-29",
    periodEnd: "2026-12-05",
    status: "approved",
    ruleVersionIds: ["nmw-21plus-v2", "nmw-apprentice-v2", "ssp-v2"],
    contentHash: "synthetic-approved-2026-12-05",
    idempotencyKey: "payroll-instruction:2026-11-29:2026-12-05",
    approvedBy: HR,
    approvedAt: "2026-12-07T10:00:00Z",
    personIds: ["P-AVA", "P-BEN", "P-HANA"],
  },
]

const referrals: PeopleData["referrals"] = [
  { id: "R1", referrerId: "P-ROSSCO", referredId: "P-AVA", amount: 250, createdOn: "2026-06-01", status: "paid", approvedBy: HR, paidOn: "2026-11-01", idempotencyKey: "referral-bonus:P-AVA" },
  { id: "R2", referrerId: "P-AVA", referredId: "P-GUS", amount: 250, createdOn: "2026-11-25", status: "pending", approvedBy: null, paidOn: null, idempotencyKey: "referral-bonus:P-GUS" },
]

const ledger: PeopleData["ledger"] = [
  { kind: "payroll-instruction", key: "payroll-instruction:2026-11-29:2026-12-05", recordId: "PI-2026-12-05", at: "2026-12-07T10:00:00Z" },
  { kind: "referral-bonus", key: "referral-bonus:P-AVA", recordId: "R1", at: "2026-11-01T09:00:00Z" },
  { kind: "profit-split-posting", key: "profit-split-posting:P-BEN:2026-12-09:2026-12-12", recordId: "PSP-1", at: "2026-12-14T09:00:00Z" },
  ...payslips.filter((p) => p.periodEnd === DEMO_PERIOD.end).map((p) => ({ kind: "payslip-import" as const, key: `payslip-import:${p.personId}:${p.periodStart}:${p.periodEnd}`, recordId: p.id, at: "2026-12-15T09:00:00Z" })),
]

const accounts: Account[] = [
  { id: "acc-martin", email: "martin@example.test", personIds: ["P-MARTIN"], active: true, suspended: false, role: "hr", sessions: 1, grantedPersonIds: [] },
  { id: "acc-cosmin", email: "cosmin@example.test", personIds: ["P-COSMIN"], active: true, suspended: false, role: "hr", sessions: 1, grantedPersonIds: [] },
  { id: "acc-luke", email: "luke@example.test", personIds: ["P-LUKE"], active: true, suspended: false, role: "hr", sessions: 1, grantedPersonIds: [] },
  { id: "acc-rossco", email: "rossco@example.test", personIds: ["P-ROSSCO"], active: true, suspended: false, role: "manager", sessions: 1, grantedPersonIds: ["P-FINN"] },
  { id: "acc-leland", email: "leland@example.test", personIds: ["P-LELAND"], active: false, suspended: true, role: "staff", sessions: 0, grantedPersonIds: [] },
  { id: "acc-ava", email: "ava@example.test", personIds: ["P-AVA"], active: true, suspended: false, role: "staff", sessions: 1, grantedPersonIds: [] },
  { id: "acc-ben", email: "ben@example.test", personIds: ["P-BEN"], active: true, suspended: false, role: "staff", sessions: 1, grantedPersonIds: [] },
  { id: "acc-hana", email: "hana@example.test", personIds: ["P-HANA"], active: true, suspended: false, role: "staff", sessions: 1, grantedPersonIds: [] },
  { id: "acc-finn", email: "finn@example.test", personIds: ["P-FINN"], active: true, suspended: false, role: "staff", sessions: 2, grantedPersonIds: [] },
  { id: "acc-ivy", email: "ivy@example.test", personIds: ["P-IVY"], active: true, suspended: false, role: "staff", sessions: 0, grantedPersonIds: [] },
  { id: "acc-frontdesk", email: "frontdesk@example.test", personIds: ["P-HANA", "P-BEN"], active: true, suspended: false, role: "staff", sessions: 1, grantedPersonIds: [] },
]

/** A fresh deep copy each call, so tests and requests can never share mutations. */
export function fixtureData(): PeopleData {
  return structuredClone({
    sites: SITES,
    people,
    accounts,
    lifecycle,
    changes,
    onboarding,
    rtw,
    overrides: [],
    rota,
    absences,
    payslips,
    confirmations,
    rules,
    instructions,
    referrals,
    ledger,
  })
}

// --- Demo personas (preview only) -----------------------------------------------------

export const PERSONAS = {
  martin: { label: "Martin — HR", viewer: { personId: "P-MARTIN", isHr: true } },
  cosmin: { label: "Cosmin — HR / COO", viewer: { personId: "P-COSMIN", isHr: true } },
  luke: { label: "Luke — HR lead", viewer: { personId: "P-LUKE", isHr: true } },
  rossco: { label: "Rossco — manager", viewer: { personId: "P-ROSSCO", isHr: false } },
  ava: { label: "Ava — staff", viewer: { personId: "P-AVA", isHr: false } },
  ben: { label: "Ben — staff", viewer: { personId: "P-BEN", isHr: false } },
  leland: { label: "Leland pattern — suspended", viewer: { personId: "P-LELAND", isHr: false, accountSuspended: true } },
} satisfies Record<string, { label: string; viewer: Viewer }>

export type PersonaKey = keyof typeof PERSONAS

export function parsePersona(raw: string | null | undefined): PersonaKey {
  return raw && raw in PERSONAS ? (raw as PersonaKey) : "martin"
}
