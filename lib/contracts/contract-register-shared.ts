// Contract register + breach ascertainment — pure rules (Martin, 23 Dec 2026).
//
// - The register is append-only; the current entry is the latest row per person.
// - People whose status needs an agreement (self-employed, sublet) with a contract
//   marked Missing get an HR action "Obtain and file the signed contract for X"
//   (owners Luke + Cosmin, escalation to Cosmin). It closes only when the contract
//   is On file WITH a Drive link. The weekly sweep re-raises it if it was closed
//   while the contract is still Missing.
// - Breach ascertainment only PROPOSES: weeks where RTB was expected but not
//   received, outstanding beyond the contract's due + grace days, raise a
//   POTENTIAL breach with evidence. Only the existing two-step HR confirmation
//   creates a breach.

import type { EmploymentType } from "../people/types"

export type ContractStatus = "on-file" | "missing"
export type PaymentFrequency = "weekly" | "fortnightly" | "four-weekly" | "monthly"
export type ContractSourceKind = "muse-intake" | "hr-manual" | "script"

export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = { "on-file": "On file", missing: "Missing" }
export const FREQUENCY_LABEL: Record<PaymentFrequency, string> = {
  weekly: "Weekly",
  fortnightly: "Fortnightly",
  "four-weekly": "Every four weeks",
  monthly: "Monthly",
}
export const FREQUENCIES = Object.keys(FREQUENCY_LABEL) as PaymentFrequency[]

export const INITIAL_DRIVE_CHECK_SOURCE = "Drive check by Martin's Muse, 23 Dec 2026"

/** Fields that make up one register entry (everything except who/when). */
export type ContractInput = {
  status: ContractStatus
  contractType: string | null
  contractDate: string | null
  driveUrl: string | null
  splitPercent: number | null
  fixedAmountPence: number | null
  paymentFrequency: PaymentFrequency | null
  paymentDueDays: number | null
  graceDays: number | null
  noticePeriodDays: number | null
  lateInterestTerms: string | null
  note: string | null
}

export type ContractRecord = ContractInput & {
  id: number
  barberId: number
  source: string
  sourceKind: ContractSourceKind
  recordedByName: string
  recordedAt: string
  supersedesId: number | null
}

export const CONTRACT_FIELDS: (keyof ContractInput)[] = [
  "status",
  "contractType",
  "contractDate",
  "driveUrl",
  "splitPercent",
  "fixedAmountPence",
  "paymentFrequency",
  "paymentDueDays",
  "graceDays",
  "noticePeriodDays",
  "lateInterestTerms",
  "note",
]

export const TERM_FIELDS: (keyof ContractInput)[] = [
  "splitPercent",
  "fixedAmountPence",
  "paymentFrequency",
  "paymentDueDays",
  "graceDays",
  "noticePeriodDays",
  "lateInterestTerms",
]

export const FIELD_LABEL: Record<keyof ContractInput, string> = {
  status: "Contract status",
  contractType: "Contract type",
  contractDate: "Contract date",
  driveUrl: "Signed document (Drive)",
  splitPercent: "Split to LTZ (%)",
  fixedAmountPence: "Fixed amount",
  paymentFrequency: "Payment frequency",
  paymentDueDays: "Payment due (days after period end)",
  graceDays: "Grace period (days)",
  noticePeriodDays: "Notice period (days)",
  lateInterestTerms: "Late interest terms",
  note: "Note",
}

const DRIVE_RE = /^https:\/\/(drive|docs)\.google\.com\/\S+$/
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/

const blank = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "")

function intIn(v: unknown, min: number, max: number, label: string): { ok: true; v: number | null } | { ok: false; error: string } {
  if (blank(v)) return { ok: true, v: null }
  const n = typeof v === "number" ? v : Number(String(v).trim())
  if (!Number.isInteger(n) || n < min || n > max) return { ok: false, error: `${label} must be a whole number from ${min} to ${max}.` }
  return { ok: true, v: n }
}

function text(v: unknown, max: number, label: string): { ok: true; v: string | null } | { ok: false; error: string } {
  if (blank(v)) return { ok: true, v: null }
  const s = String(v).trim()
  if (s.length > max) return { ok: false, error: `${label} is too long (max ${max}).` }
  return { ok: true, v: s }
}

/** Money as "£12.50" / "12.50" / pence number (for intake: fixedAmountPence). */
export function parsePounds(v: unknown): number | null | "invalid" {
  if (blank(v)) return null
  const s = String(v).replace(/[£,\s]/g, "")
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return "invalid"
  const [whole, frac = ""] = s.split(".")
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"))
}

/** Validates a raw entry (form or intake). Unknown keys are ignored. */
export function validateContractInput(
  raw: Record<string, unknown>,
  todayIso: string,
): { ok: true; value: ContractInput } | { ok: false; error: string } {
  const status = raw.status
  if (status !== "on-file" && status !== "missing") return { ok: false, error: "Status must be on-file or missing." }

  const type = text(raw.contractType, 120, "Contract type")
  if (!type.ok) return type
  if (type.v != null && type.v.length < 2) return { ok: false, error: "Contract type is too short." }

  let contractDate: string | null = null
  if (!blank(raw.contractDate)) {
    const d = String(raw.contractDate).trim()
    if (!ISO_RE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return { ok: false, error: "Contract date must be YYYY-MM-DD." }
    if (d > todayIso) return { ok: false, error: "Contract date can't be in the future." }
    contractDate = d
  }

  let driveUrl: string | null = null
  if (!blank(raw.driveUrl)) {
    const u = String(raw.driveUrl).trim()
    if (!DRIVE_RE.test(u) || u.length > 600) return { ok: false, error: "Drive link must be a Google Drive or Docs link (https://drive.google.com/… or https://docs.google.com/…)." }
    driveUrl = u
  }
  if (status === "missing" && driveUrl) return { ok: false, error: "A missing contract can't have a Drive link — mark it On file instead." }

  let splitPercent: number | null = null
  if (!blank(raw.splitPercent)) {
    const n = Number(String(raw.splitPercent).replace("%", "").trim())
    if (!Number.isFinite(n) || n < 0 || n > 100 || Math.round(n * 100) !== n * 100) return { ok: false, error: "Split must be a percentage from 0 to 100 (max 2 decimals)." }
    splitPercent = n
  }

  let fixedAmountPence: number | null = null
  if (!blank(raw.fixedAmountPence)) {
    const n = Number(raw.fixedAmountPence)
    if (!Number.isInteger(n) || n < 0) return { ok: false, error: "Fixed amount (pence) must be a whole number." }
    fixedAmountPence = n
  } else if (!blank(raw.fixedAmount)) {
    const p = parsePounds(raw.fixedAmount)
    if (p === "invalid") return { ok: false, error: "Fixed amount must be in pounds, e.g. 150 or 150.00." }
    fixedAmountPence = p
  }

  let paymentFrequency: PaymentFrequency | null = null
  if (!blank(raw.paymentFrequency)) {
    const f = String(raw.paymentFrequency)
    if (!(FREQUENCIES as string[]).includes(f)) return { ok: false, error: "Payment frequency must be weekly, fortnightly, four-weekly or monthly." }
    paymentFrequency = f as PaymentFrequency
  }

  const due = intIn(raw.paymentDueDays, 0, 90, "Payment due days")
  if (!due.ok) return due
  const grace = intIn(raw.graceDays, 0, 90, "Grace days")
  if (!grace.ok) return grace
  const notice = intIn(raw.noticePeriodDays, 0, 365, "Notice period")
  if (!notice.ok) return notice
  const interest = text(raw.lateInterestTerms, 1000, "Late interest terms")
  if (!interest.ok) return interest
  const note = text(raw.note, 1000, "Note")
  if (!note.ok) return note

  return {
    ok: true,
    value: {
      status,
      contractType: type.v,
      contractDate,
      driveUrl,
      splitPercent,
      fixedAmountPence,
      paymentFrequency,
      paymentDueDays: due.v,
      graceDays: grace.v,
      noticePeriodDays: notice.v,
      lateInterestTerms: interest.v,
      note: note.v,
    },
  }
}

/** Fields that differ from the current entry (all fields when there is none). */
export function changedContractFields(current: ContractInput | null, next: ContractInput): (keyof ContractInput)[] {
  return CONTRACT_FIELDS.filter((k) => (current ? current[k] : null) !== next[k] || (!current && next[k] != null))
}

/**
 * Merge an update onto the current entry: a field missing from the update keeps
 * its current value (so Muse can send only the terms it extracted). Explicit null
 * clears it.
 */
export function mergeContractUpdate(current: ContractInput | null, raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of CONTRACT_FIELDS) out[k] = Object.hasOwn(raw, k) ? raw[k] : current ? current[k] : null
  if (Object.hasOwn(raw, "fixedAmount") && !Object.hasOwn(raw, "fixedAmountPence")) {
    out.fixedAmountPence = null
    out.fixedAmount = raw.fixedAmount
  }
  // Marking a contract Missing drops a stale Drive link.
  if (out.status === "missing" && !Object.hasOwn(raw, "driveUrl")) out.driveUrl = null
  return out
}

export const needsAgreement = (t: EmploymentType | null | undefined) => t === "self-employed" || t === "sublet"

export const hasTerms = (c: ContractInput | null | undefined) => !!c && (c.splitPercent != null || c.fixedAmountPence != null)

export type RegisterState = "on-file" | "on-file-no-link" | "missing" | "not-recorded"

export const REGISTER_STATE_LABEL: Record<RegisterState, string> = {
  "on-file": "On file",
  "on-file-no-link": "On file — Drive link not recorded",
  missing: "Missing",
  "not-recorded": "Not recorded",
}

export function registerState(c: ContractInput | null): RegisterState {
  if (!c) return "not-recorded"
  if (c.status === "missing") return "missing"
  return c.driveUrl ? "on-file" : "on-file-no-link"
}

/** Gaps shown on the record and register (never guessed). */
export function contractGaps(c: ContractInput | null, employmentType: EmploymentType | null): string[] {
  const gaps: string[] = []
  if (!c) {
    if (needsAgreement(employmentType)) gaps.push("No contract entry recorded")
    return gaps
  }
  if (c.status === "missing") gaps.push("Signed contract missing")
  if (c.status === "on-file" && !c.driveUrl) gaps.push("Drive link to the signed document not recorded")
  if (c.status === "on-file" && !c.contractType) gaps.push("Contract type not recorded")
  if (c.status === "on-file" && !hasTerms(c)) gaps.push("Key terms not extracted yet")
  return gaps
}

// ---------------------------------------------------------------------------
// Missing-contract HR actions

export const contractActionRef = (barberId: number) => `contract-missing:${barberId}`
export const contractActionTitle = (name: string) => `Obtain and file the signed contract for ${name}`
export const CONTRACT_ACTION_DUE_DAYS = 7
export const CONTRACT_ACTION_SOURCE = "Automatic: contract register (status Missing)"

export function contractActionDescription(name: string, reraised: boolean): string {
  return [
    `${name}'s status needs a signed agreement (self-employed or sublet) and the contract register shows it as Missing.`,
    "Obtain the signed contract, save it in Google Drive, then mark the contract On file with the Drive link on their People record (or have Muse send it through the contract intake).",
    "This action closes automatically only when the contract is On file with a Drive link. The weekly contract sweep re-raises it if it is closed while the contract is still Missing.",
    "Owners: Luke Dilly (HR) and Cosmin (COO). Escalation goes to Cosmin only.",
    reraised ? "Re-raised by the weekly sweep: an earlier action was closed but the contract is still Missing." : null,
  ]
    .filter(Boolean)
    .join("\n\n")
}

export const CONTRACT_ACTION_CHECKLIST = [
  "Signed contract obtained",
  "Saved in Google Drive",
  "Marked On file with the Drive link on the People record",
]

export type SweepPerson = {
  barberId: number
  name: string
  active: boolean
  employmentType: EmploymentType | null
  contract: ContractInput | null
}

export type SweepAction = { id: number; barberId: number; open: boolean }

export type ContractActionOp =
  | { kind: "create"; barberId: number; name: string; dueDate: string; reraised: boolean }
  | { kind: "close"; actionId: number; barberId: number; name: string }

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * Plan for the missing-contract actions. Scope: anyone whose status needs an
 * agreement and whose contract is Missing (active or not — a leaver can still
 * owe a signed agreement). On file with a Drive link closes open actions.
 */
export function planContractActions(people: SweepPerson[], actions: SweepAction[], todayIso: string): ContractActionOp[] {
  const ops: ContractActionOp[] = []
  for (const p of people) {
    const mine = actions.filter((a) => a.barberId === p.barberId)
    const open = mine.filter((a) => a.open)
    const state = registerState(p.contract)
    if (state === "missing" && needsAgreement(p.employmentType)) {
      if (open.length === 0)
        ops.push({
          kind: "create",
          barberId: p.barberId,
          name: p.name,
          dueDate: addDaysIso(todayIso, CONTRACT_ACTION_DUE_DAYS),
          reraised: mine.length > 0,
        })
    } else if (state === "on-file") {
      for (const a of open) ops.push({ kind: "close", actionId: a.id, barberId: p.barberId, name: p.name })
    }
  }
  return ops
}

// ---------------------------------------------------------------------------
// Breach ascertainment

export type RtbWeek = {
  weekEnding: string
  /** Recorded RTB due to LTZ that week (cash_rent + card_rent), in pence. */
  expectedPence: number
  /** weekly_takings.transfer_completed — the RTB reached LTZ. */
  transferCompleted: boolean
}

export type EvidenceWeek = {
  weekEnding: string
  dueBy: string
  expectedPence: number
  receivedPence: number
  shortfallPence: number
  outstandingBeyondTerms: boolean
  runningPence: number
}

export type Ascertainment =
  | { kind: "not-assessed"; reason: string }
  | { kind: "clear"; weeksChecked: number }
  | {
      kind: "potential"
      flagKey: string
      firstWeek: string
      lastWeek: string
      weeks: EvidenceWeek[]
      outstandingWeeks: number
      totalShortfallPence: number
      reason: string
      weeksChecked: number
    }

/**
 * Expected vs received per week, as the RTB reconciliation already records it.
 * A week counts toward a potential breach when RTB was due and the transfer was
 * not made (payment missed entirely), and it is still outstanding after the
 * contract's payment-due + grace days.
 */
export function ascertainBreach(
  barberId: number,
  contract: ContractInput | null,
  weeks: RtbWeek[],
  todayIso: string,
): Ascertainment {
  if (!contract || contract.status !== "on-file") return { kind: "not-assessed", reason: "No contract on file." }
  if (!hasTerms(contract)) return { kind: "not-assessed", reason: "Key terms not recorded yet." }
  if (contract.splitPercent == null)
    return { kind: "not-assessed", reason: "Fixed-amount terms: the app holds no per-person receipt record to reconcile against." }

  const lag = (contract.paymentDueDays ?? 0) + (contract.graceDays ?? 0)
  const inScope = weeks
    .filter((w) => !contract.contractDate || w.weekEnding >= contract.contractDate)
    .sort((a, b) => a.weekEnding.localeCompare(b.weekEnding))
  let running = 0
  const evidence: EvidenceWeek[] = []
  for (const w of inScope) {
    if (w.expectedPence <= 0 || w.transferCompleted) continue
    const dueBy = addDaysIso(w.weekEnding, lag)
    const outstandingBeyondTerms = dueBy < todayIso
    if (outstandingBeyondTerms) running += w.expectedPence
    evidence.push({
      weekEnding: w.weekEnding,
      dueBy,
      expectedPence: w.expectedPence,
      receivedPence: 0,
      shortfallPence: w.expectedPence,
      outstandingBeyondTerms,
      runningPence: running,
    })
  }
  const outstanding = evidence.filter((e) => e.outstandingBeyondTerms)
  if (outstanding.length === 0) return { kind: "clear", weeksChecked: inScope.length }
  const first = outstanding[0].weekEnding
  return {
    kind: "potential",
    flagKey: `${barberId}:${first}`,
    firstWeek: first,
    lastWeek: outstanding[outstanding.length - 1].weekEnding,
    weeks: evidence,
    outstandingWeeks: outstanding.length,
    totalShortfallPence: running,
    reason: `Payment missed entirely for ${outstanding.length} week${outstanding.length === 1 ? "" : "s"}, outstanding beyond the contract's due/grace terms (${lag} day${lag === 1 ? "" : "s"} after week end).`,
    weeksChecked: inScope.length,
  }
}

export const fmtPence = (p: number) => `£${(p / 100).toFixed(2)}`

export const breachActionRef = (flagKey: string) => `potential-breach:${flagKey}`
export const breachActionTitle = (name: string) => `Review potential contract breach for ${name}`

/** Plain-text evidence summary for the HR action. */
export function evidenceSummary(name: string, contract: ContractInput, a: Extract<Ascertainment, { kind: "potential" }>): string {
  const lines = [
    `POTENTIAL breach — proposed by the weekly contract sweep, not confirmed. Only the two-step HR breach confirmation on ${name}'s People record can create a breach.`,
    "",
    `Reason: ${a.reason}`,
    `Contract: ${contract.contractType ?? "type not recorded"}${contract.contractDate ? ` dated ${contract.contractDate}` : ""}; split to LTZ ${contract.splitPercent}%${contract.paymentDueDays != null ? `, due ${contract.paymentDueDays} days after week end` : ""}${contract.graceDays != null ? `, grace ${contract.graceDays} days` : ""}.`,
    `Outstanding beyond terms: ${a.outstandingWeeks} week(s), running total ${fmtPence(a.totalShortfallPence)}.`,
    "",
    "Week ending | Due by | Due | Received | Shortfall | Running total",
    ...a.weeks.map(
      (w) =>
        `${w.weekEnding} | ${w.dueBy} | ${fmtPence(w.expectedPence)} | ${fmtPence(w.receivedPence)} | ${fmtPence(w.shortfallPence)} | ${w.outstandingBeyondTerms ? fmtPence(w.runningPence) : "not yet past terms"}`,
    ),
    "",
    "Source: weekly RTB reconciliation (recorded RTB vs transfer completed).",
  ]
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// Muse intake

export const CONTRACT_INTAKE_SOURCES = {
  "martin-muse": { label: "Martin's Muse", env: "RAID_INTAKE_SECRET_MARTIN_MUSE" },
  "cosmin-muse": { label: "Cosmin's Muse", env: "RAID_INTAKE_SECRET_COSMIN_MUSE" },
} as const
export type ContractIntakeSource = keyof typeof CONTRACT_INTAKE_SOURCES

export const MAX_INTAKE_ENTRIES = 50

export type IntakeEntry = { barberId: number; source: string; raw: Record<string, unknown> }

export function parseIntakeEntries(body: Record<string, unknown>): { ok: true; entries: IntakeEntry[] } | { ok: false; error: string } {
  const list = body.entries
  if (!Array.isArray(list) || list.length === 0) return { ok: false, error: "entries must be a non-empty array." }
  if (list.length > MAX_INTAKE_ENTRIES) return { ok: false, error: `At most ${MAX_INTAKE_ENTRIES} entries per request.` }
  const seen = new Set<number>()
  const entries: IntakeEntry[] = []
  for (const [i, e] of list.entries()) {
    if (!e || typeof e !== "object" || Array.isArray(e)) return { ok: false, error: `entries[${i}] must be an object.` }
    const r = e as Record<string, unknown>
    const barberId = Number(r.barberId)
    if (!Number.isInteger(barberId) || barberId <= 0) return { ok: false, error: `entries[${i}].barberId is required (see mode "register").` }
    if (seen.has(barberId)) return { ok: false, error: `entries[${i}]: barberId ${barberId} appears twice.` }
    seen.add(barberId)
    const source = typeof r.source === "string" ? r.source.trim() : ""
    if (source.length < 3 || source.length > 300) return { ok: false, error: `entries[${i}].source must say where this came from (3–300 characters).` }
    const raw: Record<string, unknown> = {}
    for (const k of [...CONTRACT_FIELDS, "fixedAmount"]) if (Object.hasOwn(r, k)) raw[k] = r[k]
    entries.push({ barberId, source, raw })
  }
  return { ok: true, entries }
}
