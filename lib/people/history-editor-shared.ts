// HR history editor: rules for recording PAST facts in person_attribute_history.
// Pure (no server imports) so the card, the action and the tests share one policy.
//
// Integrity rules:
// - HR leads only, never on their own record.
// - Past dates only; the row is stamped with today's recorded-at, so a historical
//   entry is always visibly "recorded later", never presented as contemporaneous.
// - Append-only: an existing (attr, date) entry is never overwritten.
// - Every entry names its evidence basis; a statement stays a statement.
// - Nothing changes what is in force today. Current values are changed through the
//   normal team / employment-type screens, which own their downstream effects
//   (TaxAssist, pay oversight, apprentice targets, rota).
import { isHrUser, type RuleUser } from "../access-rules"

export const HISTORY_ATTRS = ["employmentType", "role", "siteId", "managerId", "weeklyHours"] as const
export type HistoryAttr = (typeof HISTORY_ATTRS)[number]

export const ATTR_LABEL: Record<HistoryAttr, string> = {
  employmentType: "Employment type",
  role: "Role",
  siteId: "Site",
  managerId: "Manager",
  weeklyHours: "Contracted weekly hours",
}

export const EVIDENCE_BASES = ["contract", "payslip", "hmrc", "statement", "other"] as const
export type EvidenceBasis = (typeof EVIDENCE_BASES)[number]

export const BASIS_LABEL: Record<EvidenceBasis, string> = {
  contract: "Contract",
  payslip: "Payslip",
  hmrc: "HMRC record",
  statement: "Statement (no document)",
  other: "Other document",
}

export const ROLE_VALUES = ["Apprentice", "Junior Barber", "Barber", "Senior Barber", "Manager", "COO"] as const
export const EMPLOYMENT_VALUES = ["employed", "self-employed", "sublet"] as const

/** Form token for "ended / none" (null in history: employment ended, no manager). */
export const NONE = "__none__"
export const NULLABLE_ATTRS: readonly HistoryAttr[] = ["employmentType", "managerId"]

export const EARLIEST_DATE = "2000-01-01"
export const TEXT_MAX = 500

export type HistoryRow = {
  id: number
  attr: HistoryAttr
  value: unknown
  effectiveFrom: string
  dateEvidenced: boolean
  evidence: string | null
  reason: string
  actorUserId: string
  actorName: string
  recordedAt: string
}

export type HistoryInput = {
  barberId: number
  attr: string
  value: string
  effectiveFrom: string
  dateEvidenced: boolean
  basis: string
  evidence: string
  reason: string
}

export type HistoryOptions = { siteIds: number[]; managerIds: string[] }

export type HistoryContext = {
  today: string
  actor: RuleUser
  /** Login user id of the person whose record this is (null if no login). */
  targetUserId: string | null
  options: HistoryOptions
  /** Live current value per attr from the person record (role/site/manager). */
  live: Partial<Record<HistoryAttr, unknown>>
}

export const canEditHistory = (user: RuleUser): boolean => isHrUser(user)

const isIso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`))
const isAttr = (a: string): a is HistoryAttr => (HISTORY_ATTRS as readonly string[]).includes(a)
const isBasis = (b: string): b is EvidenceBasis => (EVIDENCE_BASES as readonly string[]).includes(b)
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export function parseValue(
  attr: HistoryAttr,
  raw: string,
  options: HistoryOptions,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const v = raw.trim()
  if (v === NONE) {
    return NULLABLE_ATTRS.includes(attr)
      ? { ok: true, value: null }
      : { ok: false, error: `${ATTR_LABEL[attr]} needs a value.` }
  }
  if (!v) return { ok: false, error: "Choose a value." }
  switch (attr) {
    case "employmentType":
      return (EMPLOYMENT_VALUES as readonly string[]).includes(v)
        ? { ok: true, value: v }
        : { ok: false, error: "Unknown employment type." }
    case "role":
      return (ROLE_VALUES as readonly string[]).includes(v) ? { ok: true, value: v } : { ok: false, error: "Unknown role." }
    case "siteId": {
      const n = Number(v)
      return options.siteIds.includes(n) ? { ok: true, value: n } : { ok: false, error: "Unknown site." }
    }
    case "managerId":
      return options.managerIds.includes(v) ? { ok: true, value: v } : { ok: false, error: "Unknown manager." }
    case "weeklyHours": {
      const n = Number(v)
      return Number.isFinite(n) && n > 0 && n <= 60 && Math.round(n * 4) === n * 4
        ? { ok: true, value: n }
        : { ok: false, error: "Weekly hours must be between 0.25 and 60, in quarter hours." }
    }
  }
}

/** The row in force on a date for one attr (latest effectiveFrom <= date, ties by id). */
export function inForce(rows: readonly Pick<HistoryRow, "id" | "attr" | "effectiveFrom" | "value">[], attr: HistoryAttr, date: string) {
  return (
    rows
      .filter((r) => r.attr === attr && r.effectiveFrom <= date)
      .sort((a, b) => (a.effectiveFrom === b.effectiveFrom ? a.id - b.id : a.effectiveFrom < b.effectiveFrom ? -1 : 1))
      .at(-1) ?? null
  )
}

/** Why a historical entry must be refused, or null. */
export function validateHistoryEntry(rows: readonly HistoryRow[], input: HistoryInput, ctx: HistoryContext): string | null {
  if (!canEditHistory(ctx.actor)) return "Only HR leads (Martin, Cosmin, Luke) can record history."
  if (!Number.isInteger(input.barberId) || input.barberId <= 0) return "Unknown person."
  if (ctx.targetUserId && ctx.targetUserId === ctx.actor.id)
    return "You can't record history on your own record. Ask another HR lead."
  if (!isAttr(input.attr)) return "Choose what changed."
  if (!isIso(input.effectiveFrom)) return "Enter the date it took effect."
  if (input.effectiveFrom >= ctx.today)
    return "History entries are for past dates only. Use the normal screens for today or future changes."
  if (input.effectiveFrom < EARLIEST_DATE) return "That date is too early."
  if (!isBasis(input.basis)) return "Choose the evidence basis."
  const evidence = input.evidence.trim()
  if (evidence.length < 3) return "Say what the evidence is (document, who said it and when)."
  if (evidence.length > TEXT_MAX) return `Evidence must be ${TEXT_MAX} characters or fewer.`
  const reason = input.reason.trim()
  if (reason.length < 5) return "Give a reason for recording this."
  if (reason.length > TEXT_MAX) return `Reason must be ${TEXT_MAX} characters or fewer.`

  const attr = input.attr
  const parsed = parseValue(attr, input.value, ctx.options)
  if (!parsed.ok) return parsed.error

  if (rows.some((r) => r.attr === attr && r.effectiveFrom === input.effectiveFrom))
    return `There is already a ${ATTR_LABEL[attr].toLowerCase()} entry from that date. History can't be overwritten; flag a conflict to HR instead.`

  const before = inForce(rows, attr, ctx.today)
  const candidate: HistoryRow = {
    id: Number.MAX_SAFE_INTEGER,
    attr,
    value: parsed.value,
    effectiveFrom: input.effectiveFrom,
    dateEvidenced: input.dateEvidenced,
    evidence,
    reason,
    actorUserId: ctx.actor.id,
    actorName: "",
    recordedAt: "",
  }
  const after = inForce([...rows, candidate], attr, ctx.today)
  if (after?.id === candidate.id) {
    const current = attr in ctx.live ? ctx.live[attr] : before?.value
    if (!same(parsed.value, current))
      return `This would become the ${ATTR_LABEL[attr].toLowerCase()} in force today and change the current record. Record the later change (or the end) first, or use the normal screens to change today's value.`
  }
  return null
}

export const composeEvidence = (basis: EvidenceBasis, evidence: string) => `${BASIS_LABEL[basis]}: ${evidence.trim()}`

export function describeValue(
  attr: HistoryAttr,
  value: unknown,
  names: { sites: Record<number, string>; users: Record<string, string> },
): string {
  if (value == null) return attr === "managerId" ? "No manager" : attr === "employmentType" ? "Ended / not evidenced" : "Not set"
  switch (attr) {
    case "employmentType":
      return value === "employed" ? "Employed" : value === "self-employed" ? "Self-employed" : value === "sublet" ? "Sublet" : String(value)
    case "siteId":
      return names.sites[Number(value)] ?? `Site ${value}`
    case "managerId":
      return names.users[String(value)] ?? "Unknown user"
    case "weeklyHours":
      return `${value} h/week`
    default:
      return String(value)
  }
}

/** True when the row was written after the date it describes (a later record of a past fact). */
export const recordedLater = (r: Pick<HistoryRow, "effectiveFrom" | "recordedAt">) =>
  r.recordedAt.slice(0, 10) > r.effectiveFrom
