// Employment type on the person record: Employed / Self-employed / Sublet.
// Apprentice is the separate is_apprentice flag on the record.
// Sublet = rents a chair/room from LTZ; never on payroll, never treated as employed.
// Pure rules shared by the People tab, server actions and tests.
// Stored in the existing effective-dated, append-only person_attribute_history
// (attr = 'employmentType'); validation reuses validateAttrChange so the
// Stage 10 history rules (append-only, reason, HR only) apply unchanged.
// A missing or null value is NEVER treated as employed: it shows
// "No employment type recorded" and needs HR input.

import { isHrUser, type RuleUser } from "../access-rules"
import { validateAttrChange } from "./history-shared"
import { PAYROLL_TYPE_EVIDENCE } from "../nmw/payroll-overrides-shared"
import type { AttrChange, EmploymentType, ISODate } from "./types"

export const UNEVIDENCED_LABEL = "No employment type recorded"

export const EMPLOYMENT_LABEL: Record<EmploymentType, string> = {
  employed: "Employed",
  "self-employed": "Self-employed",
  sublet: "Sublet",
}

export const EMPLOYMENT_OPTIONS: EmploymentType[] = ["employed", "self-employed", "sublet"]

/** Barber 10 (Logan Stead): raised by Luke Dilly (HR lead) on 21 Dec 2026 — first record needing HR input. */
export const FIRST_HR_INPUT_BARBER_ID = 10
export const FIRST_HR_INPUT_NOTE = "Raised by Luke Dilly (HR lead), 21 Dec 2026: no evidenced employment type and no payslips since 7 Nov 2025."

/** One HR correction of an entry's effective date, read back from hr_audit_log. */
export type EffectiveDateCorrection = {
  oldDate: ISODate
  newDate: ISODate
  reason: string
  correctedBy: string
  /** ISO timestamp. */
  correctedAt: string
}

/** One row of person_attribute_history for attr = 'employmentType'. */
export type EmploymentRow = {
  id: number
  value: EmploymentType | null
  effectiveFrom: ISODate
  dateEvidenced: boolean
  evidence: string | null
  reason: string
  actorUserId: string
  actorName: string | null
  recordedAt: string
  /** Effective-date corrections on this entry, oldest first. Empty = never corrected. */
  corrections?: EffectiveDateCorrection[]
}

export type EmploymentKind = EmploymentType | "unevidenced"

export type EmploymentStatus = {
  kind: EmploymentKind
  label: string
  /** "history" = an evidenced row; "profit-split" = derived from the pay basis (as TaxAssist does); null = nothing. */
  source: "history" | "profit-split" | null
  current: EmploymentRow | null
  /** Oldest first. */
  history: EmploymentRow[]
  /** Rows dated after today (already recorded, not yet in force). */
  scheduled: EmploymentRow[]
  /** Leaver whose payroll spell is evidenced (label "Left payroll — was …"); not an HR gap. */
  leftPayroll?: boolean
}

export const canEditEmploymentType = (user: RuleUser): boolean => isHrUser(user)

const byDate = (a: EmploymentRow, b: EmploymentRow) =>
  a.effectiveFrom < b.effectiveFrom ? -1 : a.effectiveFrom > b.effectiveFrom ? 1 : a.id - b.id

/**
 * Current employment status as of `today`. A null value or no row is
 * "unevidenced" unless an in-force profit-split pay basis exists, which payroll
 * already treats as self-employed (kept identical to TaxAssist employmentOn).
 */
export function employmentStatus(
  rows: readonly EmploymentRow[],
  today: ISODate,
  opts: { profitSplitInForce?: boolean; inactive?: boolean } = {},
): EmploymentStatus {
  const history = [...rows].sort(byDate)
  const inForce = history.filter((r) => r.effectiveFrom <= today)
  const current = inForce.at(-1) ?? null
  const scheduled = history.filter((r) => r.effectiveFrom > today)
  if (current?.value === "employed" || current?.value === "self-employed" || current?.value === "sublet")
    return { kind: current.value, label: EMPLOYMENT_LABEL[current.value], source: "history", current, history, scheduled }
  if (opts.profitSplitInForce)
    return { kind: "self-employed", label: "Self-employed (from profit split)", source: "profit-split", current, history, scheduled }
  const leftAs = opts.inactive && current ? payrollLeaverType(inForce) : null
  if (leftAs)
    return { kind: "unevidenced", label: `Left payroll — was ${leftAs}`, source: "history", current, history, scheduled, leftPayroll: true }
  return { kind: "unevidenced", label: UNEVIDENCED_LABEL, source: null, current, history, scheduled }
}

/**
 * Martin ruling 24 Dec 2026: a leaver whose last typed row is a payroll-evidenced
 * Employed spell, followed by the end-of-payroll row, left as Employed/Apprentice.
 * The kind stays "unevidenced" (no current type), only the label changes.
 */
export function payrollLeaverType(inForce: readonly EmploymentRow[]): "Employed" | "Apprentice" | null {
  const last = inForce.at(-1)
  if (!last || last.value !== null) return null
  const prev = [...inForce].reverse().find((r) => r.value !== null)
  if (prev?.value !== "employed" || !prev.evidence?.startsWith(PAYROLL_TYPE_EVIDENCE)) return null
  return prev.evidence.includes("Established: Apprentice") ? "Apprentice" : "Employed"
}

export const APPRENTICE_EMPLOYED_LABEL = "Apprentice · employed"

/**
 * The one label every view shows for a person's employment type, derived from
 * the stored type plus the apprentice flag. A type derived from the pay basis
 * (profit split) is never displayed as if recorded.
 */
export function employmentDisplayLabel(
  status: Pick<EmploymentStatus, "kind" | "label" | "source" | "leftPayroll"> | null | undefined,
  isApprentice: boolean,
): string {
  if (!status || status.source === "profit-split") return UNEVIDENCED_LABEL
  if (status.kind === "employed" && isApprentice) return APPRENTICE_EMPLOYED_LABEL
  if (status.kind === "unevidenced" && !status.leftPayroll) return UNEVIDENCED_LABEL
  return status.label
}

/** Display label for any value in the history list (null = not evidenced). */
export const employmentValueLabel = (v: EmploymentType | null): string => (v ? EMPLOYMENT_LABEL[v] : UNEVIDENCED_LABEL)

/** Active people whose type needs HR input, Logan first (the case Luke raised), then by name. */
export function employmentInputQueue<T extends { id: number; name: string; active: boolean; employment: { kind: EmploymentKind } }>(
  people: readonly T[],
): T[] {
  return people
    .filter((p) => p.active && p.employment.kind === "unevidenced")
    .sort((a, b) =>
      a.id === FIRST_HR_INPUT_BARBER_ID ? -1 : b.id === FIRST_HR_INPUT_BARBER_ID ? 1 : a.name.localeCompare(b.name),
    )
}

export type EmploymentTypeInput = {
  barberId: number
  value: string
  effectiveFrom: string
  reason: string
  evidence: string
}

export const EVIDENCE_MAX = 500

/**
 * Why an HR employment-type change must be refused, or null.
 * Reuses Stage 10 validateAttrChange (HR only, valid type, reason, append-only date).
 */
export function validateEmploymentTypeChange(
  rows: readonly EmploymentRow[],
  input: EmploymentTypeInput,
  ctx: { today: ISODate; actor: RuleUser },
): string | null {
  if (!canEditEmploymentType(ctx.actor)) return "Only HR leads (Martin, Cosmin, Luke) can set employment type."
  if (!Number.isInteger(input.barberId) || input.barberId <= 0) return "Unknown person."
  const evidence = input.evidence.trim()
  if (evidence.length < 3) return "Say what evidences this (e.g. contract, HMRC record, chair-rent agreement)."
  if (evidence.length > EVIDENCE_MAX) return `Evidence must be ${EVIDENCE_MAX} characters or fewer.`
  const personId = `B-${input.barberId}`
  const existing: AttrChange[] = rows.map((r) => ({
    id: String(r.id),
    personId,
    attr: "employmentType",
    // History stores null for "not evidenced"; the shared validator compares values only.
    value: r.value as EmploymentType,
    effectiveFrom: r.effectiveFrom,
    reason: r.reason,
    changedBy: r.actorUserId,
    changedAt: r.recordedAt,
  }))
  return validateAttrChange(
    existing,
    {
      personId,
      attr: "employmentType",
      value: input.value as EmploymentType,
      effectiveFrom: input.effectiveFrom,
      reason: input.reason,
      changedBy: ctx.actor.id,
    },
    { today: ctx.today, actorIsHr: true },
  )
}

// ── Effective-date correction ────────────────────────────────────────────────
// HR may correct the effective date of an existing entry. The value, evidence and
// original reason never change; the old date, new date, reason, who and when go to
// hr_audit_log (action below) in the same statement as the change, and the entry
// shows it was corrected. Nothing is ever overwritten silently.

export const DATE_CORRECTION_ACTION = "employment-date-corrected"
export const CORRECTION_REASON_MIN = 5
export const CORRECTION_REASON_MAX = 500

export type EffectiveDateCorrectionInput = {
  barberId: number
  entryId: number
  newDate: string
  reason: string
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/
const isRealIsoDate = (s: string): boolean => {
  if (!ISO_RE.test(s)) return false
  const d = new Date(`${s}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** UK display date, e.g. "4 Nov 2025". */
export const ukDateLabel = (iso: ISODate): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" })

/** UK display date and time, e.g. "29 Dec 2026, 21:13". */
export const ukDateTimeLabel = (iso: string): string =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  })

export const isCorrected = (row: EmploymentRow): boolean => (row.corrections?.length ?? 0) > 0

/**
 * Why an HR effective-date correction must be refused, or null.
 * The entry keeps its place in the history: the new date must fall strictly between
 * its neighbours and must not clash with another entry (history keys on person + date).
 */
export function validateEffectiveDateCorrection(
  rows: readonly EmploymentRow[],
  input: EffectiveDateCorrectionInput,
  ctx: { actor: RuleUser },
): string | null {
  if (!canEditEmploymentType(ctx.actor)) return "Only HR leads (Martin, Cosmin, Luke) can correct an effective date."
  if (!Number.isInteger(input.barberId) || input.barberId <= 0) return "Unknown person."
  const sorted = [...rows].sort(byDate)
  const idx = sorted.findIndex((r) => r.id === input.entryId)
  if (idx < 0) return "That history entry was not found for this person."
  const entry = sorted[idx]
  const reason = input.reason.trim()
  if (reason.length < CORRECTION_REASON_MIN) return "Give a reason for the correction (who confirmed the right date, and how)."
  if (reason.length > CORRECTION_REASON_MAX) return `Reason must be ${CORRECTION_REASON_MAX} characters or fewer.`
  if (!isRealIsoDate(input.newDate)) return "Enter a valid corrected date."
  if (input.newDate === entry.effectiveFrom) return `The entry is already effective from ${ukDateLabel(entry.effectiveFrom)}.`
  const clash = sorted.find((r) => r.id !== entry.id && r.effectiveFrom === input.newDate)
  if (clash)
    return `Another entry (#${clash.id}, ${employmentValueLabel(clash.value)}) is already effective from ${ukDateLabel(input.newDate)}. Two entries can't share a date; correct or review that entry instead.`
  const prev = sorted[idx - 1]
  const next = sorted[idx + 1]
  if (prev && input.newDate <= prev.effectiveFrom)
    return `The corrected date must be after the previous entry (${employmentValueLabel(prev.value)} from ${ukDateLabel(prev.effectiveFrom)}), so the order of the history stays the same.`
  if (next && input.newDate >= next.effectiveFrom)
    return `The corrected date must be before the next entry (${employmentValueLabel(next.value)} from ${ukDateLabel(next.effectiveFrom)}), so the order of the history stays the same.`
  return null
}

/** The hr_audit_log line written with every correction: old date, new date, reason, who and when. */
export function buildDateCorrectionAudit(
  entry: EmploymentRow,
  input: EffectiveDateCorrectionInput,
  actor: { id: string; name: string },
  at: Date,
): {
  action: typeof DATE_CORRECTION_ACTION
  summary: string
  detail: { entryId: number; value: EmploymentType | null; oldDate: ISODate; newDate: ISODate; reason: string; correctedBy: string; correctedById: string; correctedAt: string }
} {
  const reason = input.reason.trim()
  return {
    action: DATE_CORRECTION_ACTION,
    summary: `Effective date of ${employmentValueLabel(entry.value)} entry corrected from ${ukDateLabel(entry.effectiveFrom)} to ${ukDateLabel(input.newDate)}`,
    detail: {
      entryId: entry.id,
      value: entry.value,
      oldDate: entry.effectiveFrom,
      newDate: input.newDate,
      reason,
      correctedBy: actor.name,
      correctedById: actor.id,
      correctedAt: at.toISOString(),
    },
  }
}

/** Read one audit detail back into a correction (null if it isn't one). */
export function correctionFromAudit(detail: unknown, actorName: string | null, createdAt: string): EffectiveDateCorrection | null {
  if (!detail || typeof detail !== "object") return null
  const d = detail as Record<string, unknown>
  if (typeof d.oldDate !== "string" || typeof d.newDate !== "string") return null
  return {
    oldDate: d.oldDate,
    newDate: d.newDate,
    reason: typeof d.reason === "string" ? d.reason : "",
    correctedBy: typeof d.correctedBy === "string" ? d.correctedBy : actorName ?? "Unknown",
    correctedAt: typeof d.correctedAt === "string" ? d.correctedAt : createdAt,
  }
}
