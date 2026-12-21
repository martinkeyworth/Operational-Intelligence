// Decision layer. Pure, client-safe.
//
// A decision is a question a named functional leader must answer by a date.
// State is never stored as a mutable status: it is derived from the decision
// definition plus an append-only event log (decided / sub-item resolved /
// decide-by set). Status is computed for a given "now":
//   decided   – a "decided" event exists
//   pending   – not decided, decide-by today or later (or not set)
//   overdue   – past decide-by, less than ESCALATE_AFTER_DAYS late
//   escalated – overdue for ESCALATE_AFTER_DAYS or more → Cosmin (COO, cadence owner)
//
// Notifications (live in production, daily 08:00 UK): owners get the request
// once, then a daily overdue nudge; escalation adds Cosmin. Martin (CEO) is
// never a recipient; he sees the board-level log only.

export const COSMIN = "cosmin@lessthanzerobarbers.com"
export const LUKE = "luke@lessthanzerobarbers.com"
export const MARIO = "mario@lessthanzerobarbers.com"
export const RAVI = "ravi@lessthanzerobarbers.com"
export const MARTIN = "martin@lessthanzerobarbers.com"

/** Cadence owner: overdue decisions escalate here. */
export const CADENCE_OWNER = COSMIN
/** Never a notification recipient (board-level log only). */
export const CEO = MARTIN

export const LEADER_NAME: Record<string, string> = {
  [COSMIN]: "Cosmin (COO)",
  [LUKE]: "Luke (HR)",
  [MARIO]: "Mario (Brands)",
  [RAVI]: "Ravi (Training)",
  [MARTIN]: "Martin (CEO)",
}
export const leaderName = (email: string) => LEADER_NAME[email.toLowerCase()] ?? email
export const LEADERS = [COSMIN, LUKE, MARIO, RAVI] as const

/** Days past decide-by before an overdue decision escalates to Cosmin. */
export const ESCALATE_AFTER_DAYS = 2
export const MAX_REASON = 1000
export const LIVE_SEED_LABEL = "Seeded 21 Dec 2026 (Martin's brief)"

export type DecisionStatus = "pending" | "decided" | "overdue" | "escalated"
export type DecisionArea = "HR" | "Recruitment" | "Payroll" | "Training" | "Cadence" | "Capacity"
export const AREA_ORDER: DecisionArea[] = ["HR", "Payroll", "Recruitment", "Training", "Capacity", "Cadence"]

/** Where a supporting fact came from. Anything not in the fact pack is unconfirmed. */
export type FactSource =
  | { kind: "fact-pack"; key: string }
  | { kind: "repo"; ref: string }
  | { kind: "stated"; by: string; note?: string }
  | { kind: "missing"; note: string }

export type SupportingFact = { label: string; value: string | null; source: FactSource }

export function factConfirmed(f: SupportingFact): boolean {
  return f.source.kind === "fact-pack" || f.source.kind === "repo"
}
export function sourceLabel(s: FactSource): string {
  switch (s.kind) {
    case "fact-pack":
      return `Fact pack · ${s.key}`
    case "repo":
      return `Repo · ${s.ref}`
    case "stated":
      return `Unconfirmed — stated by ${s.by}${s.note ? ` (${s.note})` : ""}; not in the fact pack`
    case "missing":
      return `Missing — ${s.note}`
  }
}

export type DecisionOption = { id: string; label: string }
export type SubItem = { id: string; question: string; alternatives?: string[] }

export type Decision = {
  id: string
  kind: "one-off" | "recurring"
  recurrence?: string
  area: DecisionArea
  title: string
  question: string
  options: DecisionOption[]
  facts: SupportingFact[]
  ownerEmails: string[]
  /** London calendar date YYYY-MM-DD, or null when not set yet. */
  decideBy: string | null
  decideByNote?: string
  /** Who may set/change decide-by (in addition to nobody else). */
  decideByEditors?: string[]
  consequence: string
  subItems?: SubItem[]
  seedLabel?: string
  origin: string
}

export type DecisionEvent =
  | { type: "decided"; decisionId: string; optionId: string; reason: string | null; by: string; at: string }
  | { type: "sub-item-resolved"; decisionId: string; subItemId: string; resolution: string; by: string; at: string }
  | { type: "decide-by-set"; decisionId: string; decideBy: string; by: string; at: string }

export type DecisionView = Decision & {
  status: DecisionStatus
  daysOverdue: number
  decided: Extract<DecisionEvent, { type: "decided" }> | null
  resolved: Record<string, Extract<DecisionEvent, { type: "sub-item-resolved" }>>
  openSubItems: SubItem[]
  escalatedTo: string | null
}

const DAY = 86_400_000
export function londonYmd(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
}
const ymdNum = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
export const isYmd = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(ymdNum(s))

/** Add working days (Mon–Fri) to a YYYY-MM-DD date. */
export function addWorkingDays(ymd: string, n: number): string {
  let t = ymdNum(ymd)
  let left = n
  while (left > 0) {
    t += DAY
    const dow = new Date(t).getUTCDay()
    if (dow !== 0 && dow !== 6) left--
  }
  return new Date(t).toISOString().slice(0, 10)
}

const eventsFor = (events: DecisionEvent[], id: string) => events.filter((e) => e.decisionId === id)

export function viewDecision(d: Decision, events: DecisionEvent[], now: Date): DecisionView {
  const mine = eventsFor(events, d.id)
  const decided = (mine.filter((e) => e.type === "decided") as Extract<DecisionEvent, { type: "decided" }>[])[0] ?? null
  const lastBy = mine.filter((e) => e.type === "decide-by-set").at(-1) as Extract<DecisionEvent, { type: "decide-by-set" }> | undefined
  const decideBy = lastBy?.decideBy ?? d.decideBy
  const resolved: DecisionView["resolved"] = {}
  for (const e of mine) if (e.type === "sub-item-resolved") resolved[e.subItemId] = e
  const openSubItems = (d.subItems ?? []).filter((s) => !resolved[s.id])
  const today = londonYmd(now)
  const daysOverdue = !decided && decideBy ? Math.max(0, Math.round((ymdNum(today) - ymdNum(decideBy)) / DAY)) : 0
  const status: DecisionStatus = decided
    ? "decided"
    : daysOverdue >= ESCALATE_AFTER_DAYS
      ? "escalated"
      : daysOverdue > 0
        ? "overdue"
        : "pending"
  return { ...d, decideBy, status, daysOverdue, decided, resolved, openSubItems, escalatedTo: status === "escalated" ? CADENCE_OWNER : null }
}

export const viewAll = (ds: Decision[], events: DecisionEvent[], now: Date) => ds.map((d) => viewDecision(d, events, now))

export const isOwner = (d: Pick<Decision, "ownerEmails">, email: string) =>
  d.ownerEmails.some((o) => o.toLowerCase() === email.toLowerCase())
export const canDecide = (d: Decision, email: string) => isOwner(d, email)
export const canSetDecideBy = (d: Decision, email: string) =>
  (d.decideByEditors ?? []).some((e) => e.toLowerCase() === email.toLowerCase())

type Fail = { ok: false; error: string }

/** One action: approve / reject / choose an option, with an optional reason. */
export function decide(
  d: Decision,
  events: DecisionEvent[],
  input: { optionId: string; reason?: string | null },
  actorEmail: string,
  now: Date,
): { ok: true; event: Extract<DecisionEvent, { type: "decided" }> } | Fail {
  if (!canDecide(d, actorEmail)) return { ok: false, error: `Only ${d.ownerEmails.map(leaderName).join(" or ")} can decide this.` }
  const v = viewDecision(d, events, now)
  if (v.decided) return { ok: false, error: "Already decided — the log is append-only." }
  if (!d.options.some((o) => o.id === input.optionId)) return { ok: false, error: "Choose one of the listed options." }
  if (v.openSubItems.length) return { ok: false, error: `${v.openSubItems.length} question(s) still unresolved — resolve each before deciding.` }
  const reason = (input.reason ?? "").trim()
  if (reason.length > MAX_REASON) return { ok: false, error: `Reason must be ${MAX_REASON} characters or fewer.` }
  return {
    ok: true,
    event: { type: "decided", decisionId: d.id, optionId: input.optionId, reason: reason || null, by: actorEmail.toLowerCase(), at: now.toISOString() },
  }
}

export function resolveSubItem(
  d: Decision,
  events: DecisionEvent[],
  input: { subItemId: string; resolution: string },
  actorEmail: string,
  now: Date,
): { ok: true; event: Extract<DecisionEvent, { type: "sub-item-resolved" }> } | Fail {
  if (!canDecide(d, actorEmail)) return { ok: false, error: `Only ${d.ownerEmails.map(leaderName).join(" or ")} can resolve this.` }
  const v = viewDecision(d, events, now)
  if (v.decided) return { ok: false, error: "Already decided." }
  const sub = d.subItems?.find((s) => s.id === input.subItemId)
  if (!sub) return { ok: false, error: "Unknown question." }
  if (v.resolved[sub.id]) return { ok: false, error: "Already resolved." }
  const resolution = input.resolution.trim()
  if (!resolution) return { ok: false, error: "Write the answer before resolving." }
  if (resolution.length > MAX_REASON) return { ok: false, error: "Answer too long." }
  if (sub.alternatives?.length && !sub.alternatives.includes(resolution) && !resolution.toLowerCase().startsWith("other:"))
    return { ok: false, error: `Pick one of ${sub.alternatives.join(" / ")} or start with "Other:".` }
  return { ok: true, event: { type: "sub-item-resolved", decisionId: d.id, subItemId: sub.id, resolution, by: actorEmail.toLowerCase(), at: now.toISOString() } }
}

export function setDecideBy(
  d: Decision,
  events: DecisionEvent[],
  decideBy: string,
  actorEmail: string,
  now: Date,
): { ok: true; event: Extract<DecisionEvent, { type: "decide-by-set" }> } | Fail {
  if (!canSetDecideBy(d, actorEmail)) return { ok: false, error: "You can't change this decide-by date." }
  if (!isYmd(decideBy)) return { ok: false, error: "Enter a valid date." }
  if (viewDecision(d, events, now).decided) return { ok: false, error: "Already decided." }
  return { ok: true, event: { type: "decide-by-set", decisionId: d.id, decideBy, by: actorEmail.toLowerCase(), at: now.toISOString() } }
}

// ---------------------------------------------------------------------------
// Cadence queue: grouped by area, unmissable escalated/overdue first, then
// oldest decide-by first; no decide-by last (flagged).
// ---------------------------------------------------------------------------

const STATUS_RANK: Record<DecisionStatus, number> = { escalated: 0, overdue: 1, pending: 2, decided: 3 }
export function compareForQueue(a: DecisionView, b: DecisionView): number {
  const s = STATUS_RANK[a.status] - STATUS_RANK[b.status]
  if (s) return s
  if (a.decideBy && b.decideBy) return a.decideBy < b.decideBy ? -1 : a.decideBy > b.decideBy ? 1 : a.id.localeCompare(b.id)
  if (a.decideBy) return -1
  if (b.decideBy) return 1
  return a.id.localeCompare(b.id)
}

export function cadenceQueue(views: DecisionView[]): { area: DecisionArea; items: DecisionView[] }[] {
  const open = views.filter((v) => v.status !== "decided")
  return AREA_ORDER.map((area) => ({ area, items: open.filter((v) => v.area === area).sort(compareForQueue) }))
    .filter((g) => g.items.length)
    .sort((a, b) => compareForQueue(a.items[0], b.items[0]))
}

export function stalled(views: DecisionView[]): DecisionView[] {
  return views.filter((v) => v.status === "overdue" || v.status === "escalated").sort((a, b) => b.daysOverdue - a.daysOverdue)
}

// ---------------------------------------------------------------------------
// Board summary per leader. A shared decision counts for every owner.
// "overdue" includes escalated. Martin is not a decision owner.
// ---------------------------------------------------------------------------

export type LeaderSummary = { email: string; name: string; made: number; pending: number; overdue: number; escalated: number }
export function boardSummary(views: DecisionView[]): LeaderSummary[] {
  const emails = new Set<string>(LEADERS)
  for (const v of views) for (const o of v.ownerEmails) emails.add(o.toLowerCase())
  return [...emails].map((email) => {
    const mine = views.filter((v) => isOwner(v, email))
    return {
      email,
      name: leaderName(email),
      made: mine.filter((v) => v.status === "decided").length,
      pending: mine.filter((v) => v.status === "pending").length,
      overdue: mine.filter((v) => v.status === "overdue" || v.status === "escalated").length,
      escalated: mine.filter((v) => v.status === "escalated").length,
    }
  })
}

// ---------------------------------------------------------------------------
// Notifications. Owners get the request once and a daily overdue nudge;
// escalation (ESCALATE_AFTER_DAYS past decide-by) adds Cosmin. Martin is
// always stripped. Idempotency keys make re-runs on the same day no-ops.
// ---------------------------------------------------------------------------

export type NotificationStage = "request" | "overdue" | "escalation"
export const NOTIFY_KIND: Record<NotificationStage, string> = {
  request: "decision-request",
  overdue: "decision-overdue",
  escalation: "decision-escalation",
}
export const NOTIFICATIONS_NOTE = "Owners are emailed the request, then a daily nudge once overdue; escalations also go to Cosmin. Martin is never emailed."

export type NotificationPlan = { stage: NotificationStage; recipients: string[]; reason: string }

export function notificationRecipients(v: Pick<DecisionView, "status" | "ownerEmails">): string[] {
  const base = v.status === "escalated" ? [...v.ownerEmails, CADENCE_OWNER] : v.ownerEmails
  return [...new Set(base.map((e) => e.toLowerCase()))].filter((e) => e !== CEO)
}

export function notificationPlan(v: DecisionView): NotificationPlan | null {
  if (v.status === "decided") return null
  const stage: NotificationStage = v.status === "escalated" ? "escalation" : v.status === "overdue" ? "overdue" : "request"
  const reason =
    stage === "escalation"
      ? `Escalated to Cosmin: ${v.daysOverdue} day(s) past decide-by`
      : stage === "overdue"
        ? `Overdue nudge to owner(s): ${v.daysOverdue} day(s) past decide-by`
        : "Decision request to owner(s)"
  return { stage, recipients: notificationRecipients(v), reason }
}

export type PlannedNotice = { key: string; decisionId: string; title: string; recipient: string; stage: NotificationStage; daysOverdue: number; decideBy: string | null }

export function noticeKey(decisionId: string, recipient: string, stage: NotificationStage, now: Date): string {
  return stage === "request" ? `${decisionId}|${recipient}|request` : `${decisionId}|${recipient}|${stage}|${londonYmd(now)}`
}

/** What to send now, skipping keys already sent. Pure. */
export function planNotices(views: DecisionView[], now: Date, alreadySent: ReadonlySet<string>): PlannedNotice[] {
  const out: PlannedNotice[] = []
  for (const v of views) {
    const plan = notificationPlan(v)
    if (!plan) continue
    for (const recipient of plan.recipients) {
      const key = noticeKey(v.id, recipient, plan.stage, now)
      if (alreadySent.has(key)) continue
      out.push({ key, decisionId: v.id, title: v.title, recipient, stage: plan.stage, daysOverdue: v.daysOverdue, decideBy: v.decideBy })
    }
  }
  return out
}

/** One email per recipient per run. */
export function groupNoticesByRecipient(notices: PlannedNotice[]): Map<string, PlannedNotice[]> {
  const m = new Map<string, PlannedNotice[]>()
  for (const n of notices) m.set(n.recipient, [...(m.get(n.recipient) ?? []), n])
  return m
}

export const STATUS_LABEL: Record<DecisionStatus, string> = {
  pending: "Pending",
  decided: "Decided",
  overdue: "Overdue",
  escalated: "Escalated to Cosmin",
}
