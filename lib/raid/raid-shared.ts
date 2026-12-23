// Stage 11 RAID (Risks, Assumptions, Issues, Dependencies). Pure, client-safe and
// tested. Every server action runs these rules before writing; the UI only mirrors them.

import type { RuleUser } from "../access-rules"
import { AREA_OWNERS, FEED_AREAS, type FeedArea } from "../feeds/registry-shared"

export type RaidType = "R" | "A" | "I" | "D"
export const RAID_TYPES: RaidType[] = ["R", "A", "I", "D"]
export const TYPE_LABEL: Record<RaidType, string> = { R: "Risk", A: "Assumption", I: "Issue", D: "Dependency" }

export type Level = "low" | "medium" | "high" | "critical"
export const LEVELS: Level[] = ["low", "medium", "high", "critical"]
/**
 * Display labels. "critical" stays as the stored escalation value (DB check +
 * escalation rules) but is never shown as "Critical" — it reads "High".
 */
export const LEVEL_LABEL: Record<Level, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "High",
}
/** Form options: "critical" is shown as an escalated High, never as "Critical". */
export const LEVEL_OPTION_LABEL: Record<Level, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "High — escalated",
}
const rank = (l: Level) => LEVELS.indexOf(l)

export type RaidState = "open" | "assessing" | "actioning" | "decision-pending" | "monitoring" | "closed" | "reopened" | "merged"
export const STATE_LABEL: Record<RaidState, string> = {
  open: "Open",
  assessing: "Assessing",
  actioning: "Actioning",
  "decision-pending": "Decision pending",
  monitoring: "Monitoring",
  closed: "Closed",
  reopened: "Reopened",
  merged: "Merged",
}

/** Where an item came from. A feed source carries the Stage 11 exception it was raised from. */
export type RaidSource =
  | { kind: "feed"; feedId: string; exceptionKind: string }
  | { kind: "meeting" | "review" | "audit" | "incident" | "person"; detail: string }

export type RaidLinks = { kpiKey?: string | null; personId?: string | null; project?: string | null }

export type DecisionNeed = { needed: false } | { needed: true; what: string; by: string; byDate: string }

export type RaidDraft = {
  type: RaidType
  title: string
  description: string
  ownerName: string
  ownerEmail: string
  area: FeedArea
  siteId: number | null
  impact: Level
  severity: Level
  likelihood: Level | null
  dueDate: string
  reviewDate: string
  source: RaidSource
  links: RaidLinks
  nextAction: string
  decision: DecisionNeed
}

export type RaidEvent = {
  at: string
  actor: string
  kind: "created" | "transition" | "decision" | "retest" | "action" | "escalation" | "merged-in" | "merged-into" | "closed" | "edit"
  from?: RaidState
  to?: RaidState
  reason: string
}

export type RaidDecision = {
  options: string[]
  decision: string
  decisionMaker: string
  date: string
  rationale: string
  resultingActions: string[]
}

export type RaidRetest = { at: string; actor: string; result: "pass" | "fail" | "changed"; evidence: string }
export type RaidAction = { id: string; text: string; owner: string; due: string; done: boolean }
export type RaidClosure = { evidence: string; residual: string; retestOutcome: RaidRetest["result"] | null; at: string; actor: string }

export type RaidItem = RaidDraft & {
  id: number
  ref: string
  state: RaidState
  createdAt: string
  nextRetestDate: string | null
  decisions: RaidDecision[]
  retests: RaidRetest[]
  actions: RaidAction[]
  history: RaidEvent[]
  closure: RaidClosure | null
  mergedIntoId: number | null
  synthetic?: boolean
}

// --- helpers -----------------------------------------------------------------

const ISO = /^\d{4}-\d{2}-\d{2}$/
const isDate = (s: unknown): s is string => typeof s === "string" && ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
const blank = (s: unknown) => typeof s !== "string" || s.trim().length === 0
export const dayMs = 86_400_000
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const dayStart = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
/** Whole days a date is past `now` (0 when not overdue). */
export const daysOverdue = (iso: string | null, nowMs: number) =>
  iso ? Math.max(0, Math.floor((dayStart(isoDay(nowMs)) - dayStart(iso)) / dayMs)) : 0

export const isTerminal = (s: RaidState) => s === "closed" || s === "merged"
export const isLive = (i: Pick<RaidItem, "state">) => !isTerminal(i.state)

// --- 1. mandatory fields -------------------------------------------------------

export type FieldError = { field: string; message: string }

/** Server-side gate: nothing is saved unless this returns no errors. */
export function validateDraft(d: Partial<RaidDraft>): FieldError[] {
  const e: FieldError[] = []
  const need = (field: string, ok: boolean, message: string) => {
    if (!ok) e.push({ field, message })
  }
  need("type", RAID_TYPES.includes(d.type as RaidType), "Choose Risk, Assumption, Issue or Dependency.")
  need("title", !blank(d.title) && d.title!.trim().length <= 160, "A title (up to 160 characters) is required.")
  need("description", !blank(d.description), "Describe the item.")
  need("ownerName", !blank(d.ownerName), "Name the owner.")
  need("ownerEmail", typeof d.ownerEmail === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.ownerEmail), "The owner must be a named person with an email.")
  need("area", FEED_AREAS.includes(d.area as FeedArea), "Choose the area.")
  need("impact", LEVELS.includes(d.impact as Level), "Set the impact.")
  need("severity", LEVELS.includes(d.severity as Level), "Set the severity/priority.")
  if (d.type === "R") need("likelihood", LEVELS.includes(d.likelihood as Level), "Risks need a likelihood.")
  need("dueDate", isDate(d.dueDate), "Set a due date.")
  need("reviewDate", isDate(d.reviewDate), "Set a review/retest date.")
  if (isDate(d.dueDate) && isDate(d.reviewDate) && d.reviewDate! > d.dueDate!) {
    // Allowed, but a review after the due date can't catch it slipping.
    e.push({ field: "reviewDate", message: "The review date must be on or before the due date." })
  }
  const src = d.source
  need(
    "source",
    !!src && (src.kind === "feed" ? !blank(src.feedId) && !blank(src.exceptionKind) : !blank((src as { detail?: string }).detail)),
    "Say where this came from.",
  )
  need("nextAction", !blank(d.nextAction), "State the next action.")
  const dec = d.decision
  if (!dec || typeof dec.needed !== "boolean") e.push({ field: "decision", message: "Say whether a decision is needed." })
  else if (dec.needed) {
    need("decision.what", !blank(dec.what), "Say what decision is needed.")
    need("decision.by", !blank(dec.by), "Say who must make the decision.")
    need("decision.byDate", isDate(dec.byDate), "Say when the decision is needed by.")
  }
  if (d.type === "D") need("links", !blank(d.links?.project) || !blank(d.links?.kpiKey) || !blank(d.links?.personId), "Dependencies must link the KPI, person or project they depend on.")
  return e
}

// --- 2. lifecycle --------------------------------------------------------------

export const TRANSITIONS: Record<RaidState, RaidState[]> = {
  open: ["assessing", "actioning", "decision-pending"],
  assessing: ["actioning", "decision-pending", "monitoring"],
  actioning: ["decision-pending", "monitoring", "assessing"],
  "decision-pending": ["actioning", "monitoring"],
  monitoring: ["actioning", "decision-pending", "closed"],
  reopened: ["assessing", "actioning", "decision-pending"],
  closed: ["reopened"],
  merged: [],
}

export const canTransition = (from: RaidState, to: RaidState) => TRANSITIONS[from].includes(to)

export type Result<T> = { ok: true; value: T } | { ok: false; error: string; errors?: string[] }

/**
 * Moves an item one step. Closing goes through `closeItem` (it needs evidence), and
 * nothing here can delete. Every accepted move appends an audit event.
 */
export function transition(item: RaidItem, to: RaidState, actor: string, reason: string, nowMs: number): Result<RaidItem> {
  if (blank(actor)) return { ok: false, error: "A named actor is required." }
  if (blank(reason)) return { ok: false, error: "Give a reason for the change." }
  if (to === "closed") return { ok: false, error: "Use Close, which records evidence and residual impact." }
  if (!canTransition(item.state, to)) return { ok: false, error: `Can't move from ${STATE_LABEL[item.state]} to ${STATE_LABEL[to]}.` }
  if (to === "decision-pending" && !item.decision.needed) return { ok: false, error: "Mark a decision as needed (what, by whom, by when) first." }
  const ev: RaidEvent = { at: new Date(nowMs).toISOString(), actor, kind: "transition", from: item.state, to, reason }
  return { ok: true, value: { ...item, state: to, history: [...item.history, ev] } }
}

// --- 3. dedupe + merge ---------------------------------------------------------

const STOP = new Set(["the", "a", "an", "of", "for", "to", "and", "in", "on", "at", "is", "be", "with"])
export const normaliseTitle = (t: string) =>
  t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w)).join(" ")

export const sourceKey = (s: RaidSource) => (s.kind === "feed" ? `feed:${s.feedId}:${s.exceptionKind}` : null)

const tokenOverlap = (a: string, b: string) => {
  const A = new Set(a.split(" ").filter(Boolean))
  const B = new Set(b.split(" ").filter(Boolean))
  if (!A.size || !B.size) return 0
  let n = 0
  for (const w of A) if (B.has(w)) n++
  return n / Math.min(A.size, B.size)
}

export type DuplicateMatch = { id: number; ref: string; title: string; strength: "block" | "warn"; why: string }

/**
 * Same type + same normalised title, or the same feed source, blocks creation (link
 * to the existing item instead). Same type, owner and area with a similar title warns.
 * Closed and merged items never block: a recurrence is a new item.
 */
export function findDuplicates(d: Pick<RaidDraft, "type" | "title" | "source" | "ownerEmail" | "area">, existing: RaidItem[]): DuplicateMatch[] {
  const title = normaliseTitle(d.title)
  const sk = sourceKey(d.source)
  const out: DuplicateMatch[] = []
  for (const x of existing) {
    if (!isLive(x)) continue
    const xt = normaliseTitle(x.title)
    if (x.type === d.type && xt === title) out.push({ id: x.id, ref: x.ref, title: x.title, strength: "block", why: "Same type and title" })
    else if (sk && sourceKey(x.source) === sk) out.push({ id: x.id, ref: x.ref, title: x.title, strength: "block", why: "Raised from the same feed exception" })
    else if (x.type === d.type && x.ownerEmail.toLowerCase() === d.ownerEmail.toLowerCase() && x.area === d.area && tokenOverlap(xt, title) >= 0.6)
      out.push({ id: x.id, ref: x.ref, title: x.title, strength: "warn", why: "Same type, owner and area with a similar title" })
  }
  return out
}

/** Creation is blocked by any hard match; warnings need an explicit "create anyway". */
export function dedupeDecision(matches: DuplicateMatch[], acknowledgedWarning: boolean): Result<null> {
  const block = matches.find((m) => m.strength === "block")
  if (block) return { ok: false, error: `Already logged as ${block.ref} (${block.why.toLowerCase()}). Update that item instead.` }
  if (matches.length && !acknowledgedWarning) return { ok: false, error: `Possible duplicate of ${matches.map((m) => m.ref).join(", ")}. Confirm it's different to create it.` }
  return { ok: true, value: null }
}

/**
 * Folds `dup` into `keep`. Both histories are kept (the survivor gets the duplicate's
 * events, actions, decisions and retests, tagged with their origin) and the duplicate
 * stays as a "merged" pointer, never dropped.
 */
export function mergeItems(keep: RaidItem, dup: RaidItem, actor: string, reason: string, nowMs: number): Result<{ keep: RaidItem; dup: RaidItem }> {
  if (keep.id === dup.id) return { ok: false, error: "Can't merge an item into itself." }
  if (!isLive(keep) || dup.state === "merged") return { ok: false, error: "Only live items can be merged." }
  if (keep.type !== dup.type) return { ok: false, error: "Only items of the same type can be merged." }
  if (blank(actor) || blank(reason)) return { ok: false, error: "A named actor and reason are required." }
  const at = new Date(nowMs).toISOString()
  const tagged = dup.history.map((h) => ({ ...h, reason: `[from ${dup.ref}] ${h.reason}` }))
  const mergedKeep: RaidItem = {
    ...keep,
    actions: [...keep.actions, ...dup.actions.map((a) => ({ ...a, id: `${dup.ref}:${a.id}` }))],
    decisions: [...keep.decisions, ...dup.decisions],
    retests: [...keep.retests, ...dup.retests],
    history: [...keep.history, ...tagged, { at, actor, kind: "merged-in", reason: `${dup.ref} merged in: ${reason}` }],
  }
  const mergedDup: RaidItem = {
    ...dup,
    state: "merged",
    mergedIntoId: keep.id,
    history: [...dup.history, { at, actor, kind: "merged-into", from: dup.state, to: "merged", reason: `Merged into ${keep.ref}: ${reason}` }],
  }
  return { ok: true, value: { keep: mergedKeep, dup: mergedDup } }
}

// --- 4. escalation -------------------------------------------------------------

export const COO = AREA_OWNERS.ops
export const CEO = AREA_OWNERS.strategy

export type EscalationReason = "review-overdue" | "due-overdue" | "high-severity" | "decision-overdue" | "retest-failures" | "retest-overdue"
export type Escalation = { level: 0 | 1 | 2; reasons: EscalationReason[]; routeTo: string[]; label: string }

export const REASON_LABEL: Record<EscalationReason, string> = {
  "review-overdue": "Review overdue",
  "due-overdue": "Past due date",
  "high-severity": "High impact/severity",
  "decision-overdue": "Decision past its date",
  "retest-failures": "Repeated retest failure",
  "retest-overdue": "Retest overdue",
}

export const consecutiveFails = (r: RaidRetest[]) => {
  let n = 0
  for (let i = r.length - 1; i >= 0 && r[i].result === "fail"; i--) n++
  return n
}

/**
 * Owner -> Cosmin (level 1) -> Cosmin, flagged level 2. Never the CEO (Martin, 22 Dec 2026). Escalation adds recipients and is shown
 * on the item; it never changes the owner.
 */
export function escalationFor(item: RaidItem, nowMs: number): Escalation {
  const none: Escalation = { level: 0, reasons: [], routeTo: [item.ownerEmail.toLowerCase()], label: "Not escalated" }
  if (!isLive(item)) return none
  const reasons: EscalationReason[] = []
  const reviewLate = daysOverdue(item.reviewDate, nowMs)
  const dueLate = daysOverdue(item.dueDate, nowMs)
  const decisionLate = item.decision.needed && !item.decisions.length ? daysOverdue(item.decision.byDate, nowMs) : 0
  const fails = consecutiveFails(item.retests)
  const retestLate = daysOverdue(item.nextRetestDate, nowMs)
  const high = rank(item.severity) >= rank("high") || rank(item.impact) >= rank("critical")
  if (reviewLate > 0) reasons.push("review-overdue")
  if (dueLate > 0) reasons.push("due-overdue")
  if (high) reasons.push("high-severity")
  if (decisionLate > 0) reasons.push("decision-overdue")
  if (fails >= 2) reasons.push("retest-failures")
  if (retestLate > 0) reasons.push("retest-overdue")
  if (!reasons.length) return none
  const toCeo =
    item.severity === "critical" || decisionLate > 0 || fails >= 3 || Math.max(reviewLate, dueLate, retestLate) > 14 || (item.area === "strategy" && reasons.length > 0)
  const level: 1 | 2 = toCeo ? 2 : 1
  const routeTo = [...new Set([item.ownerEmail.toLowerCase(), COO.email])]
  return { level, reasons, routeTo, label: level === 2 ? `Escalated to ${COO.name} (level 2)` : `Escalated to ${COO.name}` }
}

// --- 5. decisions --------------------------------------------------------------

export function validateDecision(d: Partial<RaidDecision>): string[] {
  const e: string[] = []
  if (!Array.isArray(d.options) || d.options.filter((o) => !blank(o)).length < 1) e.push("List the options considered.")
  if (blank(d.decision)) e.push("Record the decision.")
  if (blank(d.decisionMaker)) e.push("Name the decision-maker.")
  if (!isDate(d.date)) e.push("Give the decision date.")
  if (blank(d.rationale)) e.push("Give the rationale.")
  if (!Array.isArray(d.resultingActions)) e.push("List resulting actions (can be none).")
  return e
}

export function recordDecision(item: RaidItem, d: RaidDecision, actor: string, nowMs: number): Result<RaidItem> {
  const errors = validateDecision(d)
  if (errors.length) return { ok: false, error: errors[0], errors }
  if (!isLive(item)) return { ok: false, error: "This item is closed." }
  const at = new Date(nowMs).toISOString()
  const actions = d.resultingActions
    .filter((t) => !blank(t))
    .map((text, i) => ({ id: `d${item.decisions.length + 1}-${i + 1}`, text, owner: item.ownerName, due: item.dueDate, done: false }))
  return {
    ok: true,
    value: {
      ...item,
      decisions: [...item.decisions, d],
      actions: [...item.actions, ...actions],
      history: [...item.history, { at, actor, kind: "decision", reason: `${d.decisionMaker} decided: ${d.decision}` }],
    },
  }
}

// --- 6. retest + cadence -------------------------------------------------------

/** Days between retests by severity: weekly for high (incl. escalated), fortnightly medium, monthly low. */
export const CADENCE_DAYS: Record<Level, number> = { critical: 7, high: 7, medium: 14, low: 30 }
export const needsRetest = (t: RaidType) => t === "R" || t === "A"
export const nextRetestFrom = (fromMs: number, severity: Level) => isoDay(fromMs + CADENCE_DAYS[severity] * dayMs)

export function recordRetest(item: RaidItem, r: Omit<RaidRetest, "at">, nowMs: number): Result<RaidItem> {
  if (!needsRetest(item.type)) return { ok: false, error: "Only risks and assumptions are retested." }
  if (item.state === "merged") return { ok: false, error: "This item was merged; retest the surviving item." }
  if (!["pass", "fail", "changed"].includes(r.result)) return { ok: false, error: "Record pass, fail or changed." }
  if (blank(r.evidence)) return { ok: false, error: "Retests need evidence." }
  if (blank(r.actor)) return { ok: false, error: "A named actor is required." }
  const at = new Date(nowMs).toISOString()
  const retest: RaidRetest = { ...r, at }
  const history: RaidEvent[] = [...item.history, { at, actor: r.actor, kind: "retest", reason: `${r.result}: ${r.evidence}` }]
  let state = item.state
  if (r.result !== "pass" && (state === "closed" || state === "monitoring")) {
    history.push({ at, actor: r.actor, kind: "transition", from: state, to: "reopened", reason: `Retest ${r.result} reopened the item` })
    state = "reopened"
  }
  return {
    ok: true,
    value: {
      ...item,
      state,
      closure: state === "reopened" ? null : item.closure,
      retests: [...item.retests, retest],
      nextRetestDate: isTerminal(state) ? null : nextRetestFrom(nowMs, item.severity),
      history,
    },
  }
}

// --- 7. closure ----------------------------------------------------------------

export function closeItem(item: RaidItem, c: Omit<RaidClosure, "at">, nowMs: number): Result<RaidItem> {
  const errors: string[] = []
  if (item.state !== "monitoring") errors.push("Move the item to Monitoring before closing it.")
  if (item.decision.needed && !item.decisions.length) errors.push("A decision is needed: record it before closing.")
  if (blank(c.evidence)) errors.push("Record the evidence/outcome.")
  if (blank(c.residual)) errors.push("State the residual risk/impact.")
  if (needsRetest(item.type) && !c.retestOutcome) errors.push("Risks and assumptions need a retest outcome to close.")
  if (needsRetest(item.type) && c.retestOutcome && c.retestOutcome !== "pass") errors.push("The closing retest didn't pass: keep it open.")
  const today = isoDay(nowMs)
  const overdue = item.actions.filter((a) => !a.done && a.due < today)
  if (overdue.length) errors.push(`${overdue.length} overdue action(s) are still outstanding.`)
  if (blank(c.actor)) errors.push("A named actor is required.")
  if (errors.length) return { ok: false, error: errors[0], errors }
  const at = new Date(nowMs).toISOString()
  return {
    ok: true,
    value: {
      ...item,
      state: "closed",
      nextRetestDate: null,
      closure: { ...c, at },
      history: [...item.history, { at, actor: c.actor, kind: "closed", from: item.state, to: "closed", reason: `Evidence: ${c.evidence}. Residual: ${c.residual}` }],
    },
  }
}

// --- 8. review cadence view ---------------------------------------------------

export type ReviewBucket = { area: FeedArea; owner: string; review: RaidItem[]; retest: RaidItem[]; escalated: RaidItem[]; decisions: RaidItem[] }

/** What's due for review, retest, escalation or decision this week (to `weekEndIso`, overdue included), by area owner. */
export function reviewCadence(items: RaidItem[], nowMs: number, weekEndIso: string): ReviewBucket[] {
  return FEED_AREAS.map((area) => {
    const mine = items.filter((i) => i.area === area && isLive(i))
    return {
      area,
      owner: AREA_OWNERS[area].name,
      review: mine.filter((i) => i.reviewDate <= weekEndIso),
      retest: mine.filter((i) => needsRetest(i.type) && !!i.nextRetestDate && i.nextRetestDate <= weekEndIso),
      escalated: mine.filter((i) => escalationFor(i, nowMs).level > 0),
      decisions: mine.filter((i) => i.decision.needed && !i.decisions.length && i.decision.byDate <= weekEndIso),
    }
  })
}

// --- 9. access -----------------------------------------------------------------

const emailOf = (u: { email?: string | null }) => (u.email ?? "").trim().toLowerCase()
// Area ownership = the named owner only (People = Luke). The is_hr_lead flag is
// HR-team access and must not make anyone else the People owner.
const ownsArea = (u: RuleUser, area: FeedArea) => emailOf(u) === AREA_OWNERS[area].email

/**
 * Owners (Martin, Cosmin) see everything: Cosmin for ops and escalations, Martin for
 * strategy and escalations. Area owners see their area. Item owners see their items.
 * Site managers see live items for their own sites. Nobody else sees RAID.
 */
export function canSeeItem(u: RuleUser, i: RaidItem): boolean {
  if (u.isCompany && u.isOwner) return true
  if (u.isCompany && ownsArea(u, i.area)) return true
  if (emailOf(u) && emailOf(u) === i.ownerEmail.toLowerCase()) return true
  const sites = [...(u.siteManagerSiteIds ?? []), ...(u.managedSiteIds ?? [])]
  if (i.siteId != null && sites.includes(i.siteId)) return true
  return false
}

/** Changing an item: its owner, its area owner, or an owner. Site managers are read-only. */
export function canManageItem(u: RuleUser, i: RaidItem): boolean {
  if (u.isCompany && u.isOwner) return true
  if (u.isCompany && ownsArea(u, i.area)) return true
  return !!emailOf(u) && emailOf(u) === i.ownerEmail.toLowerCase()
}

/** Raising items: company leadership and area owners; site managers for their own sites. */
export function canRaise(u: RuleUser, area: FeedArea, siteId: number | null): boolean {
  if (u.isCompany && (u.isOwner || ownsArea(u, area) || u.canViewDashboard)) return true
  const sites = u.siteManagerSiteIds ?? []
  return siteId != null && sites.includes(siteId)
}

/** Merging and recording decisions on someone else's item stays with owners and area owners. */
export const canMerge = (u: RuleUser, i: RaidItem) => (u.isCompany && u.isOwner) || (u.isCompany && ownsArea(u, i.area))

export const canSeeRaid = (u: RuleUser) => !!u.isCompany && (u.isOwner || u.canViewDashboard || FEED_AREAS.some((a) => ownsArea(u, a))) || (u.siteManagerSiteIds ?? []).length > 0

// --- 10. derived counts --------------------------------------------------------

export type RaidCounts = {
  open: number
  byType: Record<RaidType, number>
  byOwner: Record<string, number>
  bySeverity: Record<Level, number>
  overdue: number
  escalated: number
  decisionsPending: number
  retestsDue: number
  asOf: string
  source: string
}

/** Always computed from the items; there's no way to type a count in. */
export function deriveCounts(items: RaidItem[], nowMs: number, source: string): RaidCounts {
  const live = items.filter(isLive)
  const today = isoDay(nowMs)
  const byType = { R: 0, A: 0, I: 0, D: 0 } as Record<RaidType, number>
  const bySeverity = { low: 0, medium: 0, high: 0, critical: 0 } as Record<Level, number>
  const byOwner: Record<string, number> = {}
  for (const i of live) {
    byType[i.type]++
    bySeverity[i.severity]++
    byOwner[i.ownerName] = (byOwner[i.ownerName] ?? 0) + 1
  }
  return {
    open: live.length,
    byType,
    byOwner,
    bySeverity,
    overdue: live.filter((i) => i.dueDate < today || i.reviewDate < today).length,
    escalated: live.filter((i) => escalationFor(i, nowMs).level > 0).length,
    decisionsPending: live.filter((i) => i.decision.needed && !i.decisions.length).length,
    retestsDue: live.filter((i) => needsRetest(i.type) && !!i.nextRetestDate && i.nextRetestDate <= today).length,
    asOf: new Date(nowMs).toISOString(),
    source,
  }
}

// --- 11. raise from a Stage 11 feed exception ---------------------------------

export type FeedExceptionLike = { feedId: string; feedName: string; area: FeedArea; kind: string; severity: "info" | "warn" | "bad"; detail: string; kpiKey?: string | null }

/** A pre-filled draft. The owner still reviews it, and it's deduped by its feed source on save. */
export function draftFromFeedException(x: FeedExceptionLike, nowMs: number): RaidDraft {
  const owner = AREA_OWNERS[x.area]
  const severity: Level = x.severity === "bad" ? "high" : x.severity === "warn" ? "medium" : "low"
  return {
    type: "I",
    title: `${x.feedName} feed ${x.kind.replace("-", " ")}`,
    description: x.detail,
    ownerName: owner.name,
    ownerEmail: owner.email,
    area: x.area,
    siteId: null,
    impact: severity,
    severity,
    likelihood: null,
    dueDate: isoDay(nowMs + CADENCE_DAYS[severity] * dayMs),
    reviewDate: isoDay(nowMs + Math.min(7, CADENCE_DAYS[severity]) * dayMs),
    source: { kind: "feed", feedId: x.feedId, exceptionKind: x.kind },
    links: { kpiKey: x.kpiKey ?? null, personId: null, project: null },
    nextAction: `Restore the ${x.feedName} feed or enter the figure manually.`,
    decision: { needed: false },
  }
}

/** Builds a new item from a validated draft (the store assigns the real id). */
export function newItem(d: RaidDraft, id: number, actor: string, nowMs: number): RaidItem {
  const at = new Date(nowMs).toISOString()
  return {
    ...d,
    title: d.title.trim(),
    id,
    ref: `${d.type}-${String(id).padStart(3, "0")}`,
    state: "open",
    createdAt: at,
    nextRetestDate: needsRetest(d.type) ? d.reviewDate : null,
    decisions: [],
    retests: [],
    actions: [{ id: "a1", text: d.nextAction, owner: d.ownerName, due: d.dueDate, done: false }],
    history: [{ at, actor, kind: "created", to: "open", reason: `Raised from ${d.source.kind === "feed" ? `feed ${d.source.feedId} (${d.source.exceptionKind})` : d.source.detail}` }],
    closure: null,
    mergedIntoId: null,
  }
}
