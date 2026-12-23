// Personal details on a person's record (Martin, 23 Dec 2026).
// Pure rules shared by the HR card, the self-completion prompt, server actions and tests.
// Visibility: HR only (canManagePayslips — Martin/Cosmin/Luke), plus the person's own
// missing-field prompt. A missing detail is a flagged gap: never guessed or pre-filled.

export const PERSONAL_FIELDS = [
  { key: "emergencyContactName", label: "Emergency contact name", max: 80 },
  { key: "emergencyContactRelationship", label: "Emergency contact relationship", max: 40 },
  { key: "emergencyContactPhone", label: "Emergency contact phone number", max: 30 },
  { key: "homeAddress", label: "Home address", max: 300 },
  { key: "niNumber", label: "National Insurance number", max: 13 },
  { key: "dateOfBirth", label: "Date of birth", max: 10 },
] as const

export type PersonalKey = (typeof PERSONAL_FIELDS)[number]["key"]
export type PersonalDetails = Record<PersonalKey, string | null>

export const GAP_LABEL = "Missing — not supplied"
export const MY_DETAILS_HREF = "/my-details"
export const SELF_SOURCE = "self-supplied"
export const HR_SOURCE = "hr-entered"

export const fieldLabel = (k: PersonalKey): string => PERSONAL_FIELDS.find((f) => f.key === k)!.label

const blank = (v: string | null | undefined) => v == null || String(v).trim() === ""

/** Keys with no value. Order follows PERSONAL_FIELDS. */
export function missingPersonalDetails(d: Partial<PersonalDetails> | null): PersonalKey[] {
  return PERSONAL_FIELDS.filter((f) => blank(d?.[f.key])).map((f) => f.key)
}

/**
 * Who is asked to complete their own details: anyone with a login and an active
 * record who has at least one gap. No-login (historical/alumni) records are exempt
 * and stay HR-completed gaps.
 */
export function needsSelfPrompt(p: { hasLogin: boolean; active: boolean; details: Partial<PersonalDetails> | null }): boolean {
  return p.hasLogin && p.active && missingPersonalDetails(p.details).length > 0
}

export type CompletionState = "complete" | "awaiting-person" | "hr-to-complete"

export function completionState(p: { hasLogin: boolean; active: boolean; details: Partial<PersonalDetails> | null }): CompletionState {
  if (missingPersonalDetails(p.details).length === 0) return "complete"
  return needsSelfPrompt(p) ? "awaiting-person" : "hr-to-complete"
}

export const COMPLETION_LABEL: Record<CompletionState, string> = {
  complete: "Complete",
  "awaiting-person": "Asked of the person",
  "hr-to-complete": "HR to complete (no login)",
}

// UK National Insurance number: 2 letters, 6 digits, suffix A–D. Excludes the
// prefixes HMRC never issues. Stored uppercase without spaces.
const NI_RE = /^(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\d{6}[A-D]$/

export const normaliseNi = (v: string) => v.replace(/\s+/g, "").toUpperCase()

/** "QQ 12 34 56 C" for display. HR-only screens only. */
export const formatNi = (v: string) => {
  const n = normaliseNi(v)
  return n.length === 9 ? `${n.slice(0, 2)} ${n.slice(2, 4)} ${n.slice(4, 6)} ${n.slice(6, 8)} ${n.slice(8)}` : n
}

const PHONE_RE = /^[+\d][\d\s()-]{6,}$/

/**
 * Validate a submitted set of values. Only keys present in `input` are checked;
 * an empty string means "leave unchanged" (the form never clears a value).
 */
export function validatePersonalDetails(
  input: Partial<Record<PersonalKey, string>>,
  today: string,
): { ok: true; values: Partial<PersonalDetails> } | { ok: false; error: string } {
  const values: Partial<PersonalDetails> = {}
  for (const f of PERSONAL_FIELDS) {
    const raw = input[f.key]
    if (raw == null) continue
    let v = String(raw).trim()
    if (!v) continue
    if (f.key === "niNumber") {
      v = normaliseNi(v)
      if (!NI_RE.test(v)) return { ok: false, error: "Check the National Insurance number — two letters, six numbers, then A, B, C or D." }
    } else if (v.length > f.max) return { ok: false, error: `${f.label} is too long.` }
    if (f.key === "emergencyContactPhone" && !PHONE_RE.test(v))
      return { ok: false, error: "Check the emergency contact phone number — use digits, spaces and + only." }
    if (f.key === "dateOfBirth") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)))
        return { ok: false, error: "Enter the date of birth as a full date." }
      if (v >= today) return { ok: false, error: "Date of birth must be in the past." }
      if (v < "1900-01-01") return { ok: false, error: "Check the date of birth." }
    }
    values[f.key] = v
  }
  return { ok: true, values }
}

/**
 * Which submitted values a save may write. HR may set or correct any field.
 * The person may only fill their OWN gaps — never overwrite a value already on record.
 */
export function writableChanges(
  current: Partial<PersonalDetails>,
  values: Partial<PersonalDetails>,
  source: typeof SELF_SOURCE | typeof HR_SOURCE,
): { key: PersonalKey; from: string | null; to: string }[] {
  const out: { key: PersonalKey; from: string | null; to: string }[] = []
  for (const f of PERSONAL_FIELDS) {
    const to = values[f.key]
    if (to == null) continue
    const from = current[f.key] ?? null
    if (from === to) continue
    if (source === SELF_SOURCE && !blank(from)) continue
    out.push({ key: f.key, from, to })
  }
  return out
}

/** Audit detail never carries a raw NI number: only that it was set/changed. */
export function auditDetail(changes: { key: PersonalKey; from: string | null; to: string }[]): Record<string, unknown> {
  return Object.fromEntries(
    changes.map((c) =>
      c.key === "niNumber" ? [c.key, { from: c.from ? "[set]" : null, to: "[set]" }] : [c.key, { from: c.from, to: c.to }],
    ),
  )
}
