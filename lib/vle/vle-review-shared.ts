// Monthly VLE review confirmation flag for LTZ apprentices (Martin, 24 Dec 2026).
// Pure rules shared by the intake, the person record, the chase and tests.
//
// - Scope: ONLY people whose app record is a current apprentice (is_apprentice,
//   active, no leaving date). A VLE listing never creates apprentice status.
// - Evidence: review number + status ("Approved" = complete, "Pending" = due) +
//   the date the check was made. The VLE shows no dates, so none are invented.
// - Monthly in arrears: month M's flag is expected by the 7th of M+1 (UK date).
// - Flag for M = confirmed when that month's latest check shows an approved review
//   numbered higher than any approved review in earlier months.
// - Not signed up -> "Awaiting VLE signup" (never chased for reviews).
// - Agreed break -> no chase while the latest check says so.
// - Chase: apprentice only (To), From LTZ HR, Reply-To training@; summary to Ravi.
//   Weekly re-chase, like the CPD chase. Never Martin.

import { HR_FROM } from "../hr-sender-shared"

export const VLE_SOURCE_LABEL = "VLE review check via Martin's Muse"
export const VLE_INTAKE_SOURCES = {
  "martin-muse": { label: "Martin's Muse", env: "RAID_INTAKE_SECRET_MARTIN_MUSE" },
} as const
export type VleIntakeSource = keyof typeof VLE_INTAKE_SOURCES

/** First month the flag exists for; no retrospective missing months before the feature. */
export const FLAG_START_MONTH = "2026-12"
export const DEADLINE_DAY = 7
export const RECHASE_DAYS = 7
export const MAX_ENTRIES = 50

export const VLE_CHASE_KIND = "vle-review-chase"
export const VLE_SUMMARY_KIND = "vle-review-summary"
export const VLE_CHASE_RULE = "vle-review-monthly"
export const VLE_AUDIT_ENTITY = "vle-review-check"
export const VLE_CHASE_AUDIT_ENTITY = "vle-review-chase"
export const TRAINING_REPLY_TO = "training@lessthanzerobarbers.com"
export const RAVI_EMAIL = "ravi@lessthanzerobarbers.com"

export type ReviewStatus = "approved" | "pending" | "not-signed-up"
export const REVIEW_STATUSES: ReviewStatus[] = ["approved", "pending", "not-signed-up"]

export type VleCheck = {
  id: number
  barberId: number
  month: string
  checkDate: string
  reviewNumber: number | null
  reviewStatus: ReviewStatus
  vleStatus: string | null
  onBreak: boolean
  source: string
  sourceNote: string | null
  submissionId: string
  submittedBy: string
  recordedAt: string
}

export type FlagState = "confirmed" | "due" | "awaiting-signup" | "on-break" | "missing" | "not-yet-due"

export const FLAG_LABEL: Record<FlagState, string> = {
  confirmed: "Confirmed with training provider",
  due: "Due / not confirmed",
  "awaiting-signup": "Awaiting VLE signup",
  "on-break": "Agreed break",
  missing: "Missing — no VLE check",
  "not-yet-due": "Due / not confirmed",
}

export type MonthFlag = {
  month: string
  state: FlagState
  label: string
  /** Last UK date the check for this month is expected by. */
  expectedBy: string
  check: VleCheck | null
  /** "Review 6 · Pending · checked 24 Dec 2026" */
  evidence: string | null
}

export type ApprenticeRecord = {
  barberId: number
  name: string
  isApprentice: boolean
  active: boolean
  leavingDate: string | null
  apprenticeStartDate: string | null
  loginEmail: string | null
}

export const isCurrentApprentice = (p: Pick<ApprenticeRecord, "isApprentice" | "active" | "leavingDate">, today: string) =>
  p.isApprentice && p.active && (!p.leavingDate || p.leavingDate > today)

// ---------- dates ----------

export const monthOf = (iso: string) => iso.slice(0, 7)

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

export const expectedByFor = (month: string) => `${addMonths(month, 1)}-${String(DEADLINE_DAY).padStart(2, "0")}`

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
}

export function dayLabel(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// ---------- flags ----------

const STATUS_LABEL: Record<ReviewStatus, string> = { approved: "Approved", pending: "Pending", "not-signed-up": "Not passed signup" }

export function evidenceOf(c: VleCheck): string {
  const review = c.reviewNumber == null ? "No review yet" : `Review ${c.reviewNumber}`
  const extra = c.vleStatus && c.vleStatus !== STATUS_LABEL[c.reviewStatus] ? ` · VLE status "${c.vleStatus}"` : ""
  return `${review} · ${STATUS_LABEL[c.reviewStatus]}${extra} · checked ${dayLabel(c.checkDate)}`
}

const latestFirst = (a: VleCheck, b: VleCheck) =>
  a.checkDate !== b.checkDate ? (a.checkDate < b.checkDate ? 1 : -1) : b.id - a.id

export function latestCheck(checks: readonly VleCheck[]): VleCheck | null {
  return [...checks].sort(latestFirst)[0] ?? null
}

export function monthFlag(checks: readonly VleCheck[], month: string, today: string): MonthFlag {
  const expectedBy = expectedByFor(month)
  const forMonth = checks.filter((c) => c.month === month)
  const check = latestCheck(forMonth)
  if (!check) {
    const state: FlagState = today > expectedBy ? "missing" : "not-yet-due"
    return { month, state, label: FLAG_LABEL[state], expectedBy, check: null, evidence: null }
  }
  let state: FlagState
  if (check.reviewStatus === "not-signed-up") state = "awaiting-signup"
  else if (check.onBreak) state = "on-break"
  else {
    const before = checks.filter((c) => c.month < month && c.reviewStatus === "approved" && c.reviewNumber != null)
    const bestBefore = before.length ? Math.max(...before.map((c) => c.reviewNumber as number)) : 0
    state = check.reviewStatus === "approved" && (check.reviewNumber ?? 0) > bestBefore ? "confirmed" : "due"
  }
  return { month, state, label: FLAG_LABEL[state], expectedBy, check, evidence: evidenceOf(check) }
}

/**
 * Months shown for a person, newest first. A current apprentice gets every month from
 * the later of FLAG_START_MONTH / their apprentice start up to this month. Someone who
 * has left (or isn't a current apprentice) gets no new flags: only months that already
 * hold a stored check (historical flags stay).
 */
export function flagsFor(p: ApprenticeRecord, checks: readonly VleCheck[], today: string): MonthFlag[] {
  const own = checks.filter((c) => c.barberId === p.barberId)
  const months = new Set(own.map((c) => c.month))
  if (isCurrentApprentice(p, today)) {
    const startMonth = p.apprenticeStartDate ? monthOf(p.apprenticeStartDate) : FLAG_START_MONTH
    let m = startMonth > FLAG_START_MONTH ? startMonth : FLAG_START_MONTH
    const now = monthOf(today)
    while (m <= now) {
      months.add(m)
      m = addMonths(m, 1)
    }
  }
  return [...months].sort().reverse().map((m) => monthFlag(own, m, today))
}

export type PersonVleSummary = {
  state: "awaiting-signup" | "on-break" | "chase" | "ok" | "not-in-scope"
  label: string
  outstanding: MonthFlag[]
}

/** Whole-person position used by the chase and the record card. */
export function personSummary(p: ApprenticeRecord, checks: readonly VleCheck[], today: string): PersonVleSummary {
  if (!isCurrentApprentice(p, today)) return { state: "not-in-scope", label: "Not a current apprentice — no new monthly flags", outstanding: [] }
  const own = checks.filter((c) => c.barberId === p.barberId)
  const last = latestCheck(own)
  if (last?.reviewStatus === "not-signed-up")
    return { state: "awaiting-signup", label: "Awaiting VLE signup — no review chases until signup is complete", outstanding: [] }
  if (last?.onBreak) return { state: "on-break", label: "Agreed break on the VLE — chases paused while the break lasts", outstanding: [] }
  const outstanding = flagsFor(p, checks, today).filter((f) => (f.state === "missing" || f.state === "due") && today > f.expectedBy)
  return outstanding.length
    ? { state: "chase", label: `${outstanding.length} month(s) not confirmed with the training provider`, outstanding }
    : { state: "ok", label: "Up to date", outstanding: [] }
}

// ---------- chase plan ----------

export type PriorChase = { barberId: number; at: string }

export type VleChasePlanRow = {
  barberId: number
  name: string
  months: string[]
  decision: "send" | "wait" | "no-email"
  to: string | null
  lastChaseAt: string | null
  nextChaseOn: string | null
}

export function planVleChases(input: {
  people: readonly ApprenticeRecord[]
  checks: readonly VleCheck[]
  prior: readonly PriorChase[]
  today: string
}): VleChasePlanRow[] {
  const out: VleChasePlanRow[] = []
  for (const p of input.people) {
    const s = personSummary(p, input.checks, input.today)
    if (s.state !== "chase") continue
    const last = input.prior
      .filter((c) => c.barberId === p.barberId)
      .map((c) => c.at.slice(0, 10))
      .sort()
      .at(-1) ?? null
    const nextChaseOn = last ? addDays(last, RECHASE_DAYS) : null
    const decision = !p.loginEmail ? "no-email" : nextChaseOn && input.today < nextChaseOn ? "wait" : "send"
    out.push({
      barberId: p.barberId,
      name: p.name,
      months: s.outstanding.map((f) => f.month),
      decision,
      to: p.loginEmail,
      lastChaseAt: last,
      nextChaseOn,
    })
  }
  return out
}

/** Ravi's summary goes out when a chase is sent, or weekly while someone can't be emailed. */
export function shouldSendSummary(plan: readonly VleChasePlanRow[], lastSummaryOn: string | null, today: string): boolean {
  if (plan.some((r) => r.decision === "send")) return true
  if (!plan.some((r) => r.decision === "no-email")) return false
  return !lastSummaryOn || today >= addDays(lastSummaryOn, RECHASE_DAYS)
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string)

export function buildVleChaseEmail(name: string, months: readonly string[]) {
  const list = months.map(monthLabel)
  return {
    from: HR_FROM,
    replyTo: TRAINING_REPLY_TO,
    subject: `Your monthly training-provider review is not confirmed (${list.join(", ")})`,
    html: `<p>Hi ${esc(name.split(" ")[0])},</p>
<p>Your monthly review with Achievement Training isn't showing as complete on the VLE for: <strong>${esc(list.join(", "))}</strong>.</p>
<p>Please book or complete your review with your assessor. If you think this is wrong, reply to this email and the training team will check it.</p>
<p>LTZ HR</p>`,
  }
}

export function buildVleSummaryEmail(plan: readonly VleChasePlanRow[], today: string) {
  const rows = plan
    .map(
      (r) =>
        `<tr><td>${esc(r.name)}</td><td>${esc(r.months.map(monthLabel).join(", "))}</td><td>${
          r.decision === "send" ? "Chased today" : r.decision === "no-email" ? "No email on record — not chased" : `Next chase ${dayLabel(r.nextChaseOn ?? today)}`
        }</td></tr>`,
    )
    .join("")
  return {
    from: HR_FROM,
    replyTo: TRAINING_REPLY_TO,
    subject: `Apprentice VLE reviews not confirmed [vle-summary:${today}]`,
    html: `<p>Hi Ravi,</p>
<p>These apprentices have no confirmed monthly VLE review (expected by the 7th of the following month):</p>
<table border="1" cellpadding="6" cellspacing="0"><tr><th>Apprentice</th><th>Month(s)</th><th>Chase</th></tr>${rows}</table>
<p>Flags come from the VLE check submitted by Martin's Muse; apprentices awaiting VLE signup or on an agreed break are not chased.</p>
<p>LTZ HR</p>`,
  }
}

// ---------- intake validation ----------

export type VleEntry = {
  barberId: number
  month: string
  reviewNumber: number | null
  reviewStatus: ReviewStatus
  vleStatus: string | null
  onBreak: boolean
}

export type VleSubmission = { submissionId: string; checkDate: string; sourceNote: string | null; entries: VleEntry[] }

const ISO = /^\d{4}-\d{2}-\d{2}$/
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

export function parseVleSubmission(body: Record<string, unknown>, today: string): { ok: true; value: VleSubmission } | { ok: false; error: string } {
  const submissionId = typeof body.submissionId === "string" ? body.submissionId.trim() : ""
  if (submissionId.length < 6 || submissionId.length > 100) return { ok: false, error: "submissionId must be 6–100 characters (reuse it to retry safely)." }
  const checkDate = typeof body.checkDate === "string" ? body.checkDate : ""
  if (!ISO.test(checkDate) || Number.isNaN(Date.parse(checkDate))) return { ok: false, error: "checkDate must be YYYY-MM-DD (the date the VLE was checked)." }
  if (checkDate > today) return { ok: false, error: "checkDate can't be in the future." }
  if (checkDate < addDays(today, -31)) return { ok: false, error: "checkDate is more than 31 days ago — submit a fresh VLE check." }
  let sourceNote: string | null = null
  if (body.sourceNote != null) {
    if (typeof body.sourceNote !== "string" || body.sourceNote.length > 300) return { ok: false, error: "sourceNote must be text up to 300 characters." }
    sourceNote = body.sourceNote.trim() || null
  }
  if (!Array.isArray(body.entries) || body.entries.length === 0) return { ok: false, error: "entries must be a non-empty array." }
  if (body.entries.length > MAX_ENTRIES) return { ok: false, error: `At most ${MAX_ENTRIES} entries per submission.` }

  const checkMonth = monthOf(checkDate)
  const entries: VleEntry[] = []
  const seen = new Set<string>()
  for (const [i, raw] of body.entries.entries()) {
    const at = `entries[${i}]`
    if (!raw || typeof raw !== "object") return { ok: false, error: `${at} must be an object.` }
    const e = raw as Record<string, unknown>
    if (!Number.isInteger(e.barberId) || (e.barberId as number) <= 0) return { ok: false, error: `${at}.barberId must be a person id from mode "roster".` }
    const month = e.month == null ? checkMonth : String(e.month)
    if (!MONTH.test(month)) return { ok: false, error: `${at}.month must be YYYY-MM.` }
    if (month !== checkMonth && month !== addMonths(checkMonth, -1))
      return { ok: false, error: `${at}.month must be the check's month or the month before (monthly in arrears).` }
    if (month < FLAG_START_MONTH) return { ok: false, error: `${at}.month is before the flag started (${FLAG_START_MONTH}).` }
    if (!REVIEW_STATUSES.includes(e.reviewStatus as ReviewStatus))
      return { ok: false, error: `${at}.reviewStatus must be "approved", "pending" or "not-signed-up".` }
    const reviewStatus = e.reviewStatus as ReviewStatus
    let reviewNumber: number | null = null
    if (reviewStatus === "not-signed-up") {
      if (e.reviewNumber != null) return { ok: false, error: `${at}.reviewNumber must be null when not signed up.` }
    } else {
      if (!Number.isInteger(e.reviewNumber) || (e.reviewNumber as number) < 1 || (e.reviewNumber as number) > 50)
        return { ok: false, error: `${at}.reviewNumber must be the VLE review number (1–50).` }
      reviewNumber = e.reviewNumber as number
    }
    let vleStatus: string | null = null
    if (e.vleStatus != null) {
      if (typeof e.vleStatus !== "string" || e.vleStatus.length > 100) return { ok: false, error: `${at}.vleStatus must be text up to 100 characters.` }
      vleStatus = e.vleStatus.trim() || null
    }
    if (e.onBreak != null && typeof e.onBreak !== "boolean") return { ok: false, error: `${at}.onBreak must be true or false.` }
    const onBreak = typeof e.onBreak === "boolean" ? e.onBreak : /agreed break/i.test(vleStatus ?? "")
    const key = `${e.barberId}|${month}`
    if (seen.has(key)) return { ok: false, error: `${at} repeats person ${e.barberId} for ${month}.` }
    seen.add(key)
    entries.push({ barberId: e.barberId as number, month, reviewNumber, reviewStatus, vleStatus, onBreak })
  }
  return { ok: true, value: { submissionId, checkDate, sourceNote, entries } }
}

/** Rule 4 + scope: only a current apprentice on the app record can receive a new flag. */
export function entryRefusal(p: ApprenticeRecord | undefined, today: string): string | null {
  if (!p) return "No person with that id."
  if (!p.isApprentice) return "Not an apprentice on the LTZ app record — a VLE listing never creates apprentice status."
  if (!isCurrentApprentice(p, today)) return "Apprentice record is inactive or has a leaving date — no new monthly flags (historical flags stay)."
  return null
}
