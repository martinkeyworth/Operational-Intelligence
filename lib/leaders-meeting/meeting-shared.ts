// Weekly leaders meeting: series, instances, auto-agenda, pre-meeting pack and
// Muse minutes planning. Pure (no I/O) so every rule here is unit tested.
//
// Rules: escalations route to Cosmin (COO) only; UK wall-clock times
// (Europe/London); no RAG/Critical wording; the app never emails the agenda —
// Cosmin's Muse reads it from the app and distributes it.

import { createHash } from "node:crypto"
import { isRaidEntry, raidKind } from "../raid-entry-shared"

export const TZ = "Europe/London"

export type Person = { name: string; email: string }

export const COSMIN: Person = { name: "Cosmin Sustar", email: "cosmin@lessthanzerobarbers.com" }
export const LEADERS: readonly Person[] = [
  { name: "Martin Wallis-Keyworth", email: "martin@lessthanzerobarbers.com" },
  COSMIN,
  { name: "Luke Dilly", email: "luke@lessthanzerobarbers.com" },
  { name: "Mario Karaj", email: "mario@lessthanzerobarbers.com" },
  { name: "Ravi Bhachoo", email: "ravi@lessthanzerobarbers.com" },
]
/** HR lead: owns the standing pay / NMW / breach / TaxAssist items. */
export const HR_LEAD = LEADERS[2]
export const ESCALATE_TO: Person = COSMIN

export const SERIES = {
  key: "weekly-leaders",
  title: "Weekly leaders meeting",
  /** ISO weekday of the recurring series: 1 = Monday. */
  weekday: 1,
  localTime: "08:30",
  durationMinutes: 60,
  chair: COSMIN,
  attendees: LEADERS,
  /** One-off first instance (a Tuesday, per Martin 23 Dec 2026). */
  firstDate: "2026-12-29",
  /** Weekly Monday series starts here. */
  recurringFrom: "2027-01-04",
} as const

/** True when `date` is a meeting day: the one-off first date, or a Monday on/after recurringFrom. */
export function isMeetingDate(date: string): boolean {
  if (date === SERIES.firstDate) return true
  return date >= SERIES.recurringFrom && isoWeekday(date) === SERIES.weekday
}

export const isLeaderEmail = (email: string | null | undefined) =>
  !!email && LEADERS.some((p) => p.email === email.trim().toLowerCase())

// ---------- UK time ----------

const DAY = 86_400_000
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const ymdMs = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
export const isYmd = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(ymdMs(s))

function londonWall(ms: number): { date: string; minutes: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  )
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) }
}

export const londonDate = (ms: number) => londonWall(ms).date

/** UTC ISO instant for a London wall-clock date + "HH:MM" (handles GMT/BST). */
export function londonToUtc(date: string, hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number)
  const guess = ymdMs(date) + (h * 60 + m) * 60_000
  for (const offset of [0, -60, 60]) {
    const t = guess + offset * 60_000
    const w = londonWall(t)
    if (w.date === date && w.minutes === h * 60 + m) return new Date(t).toISOString()
  }
  return new Date(guess).toISOString()
}

/** "Tuesday 29 December 2026, 08:30 UK time". */
export function fmtUk(iso: string): string {
  const d = new Date(iso)
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d)
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d)
  return `${day.replace(",", "")}, ${time} UK time`
}

const isoWeekday = (date: string) => ((new Date(ymdMs(date)).getUTCDay() + 6) % 7) + 1

export const instanceStart = (date: string) => londonToUtc(date, SERIES.localTime)

/** Date of the next meeting that hasn't started yet (never before the series' first date). */
export function nextMeetingDate(nowMs: number): string {
  let d = londonDate(nowMs)
  if (d < SERIES.firstDate) d = SERIES.firstDate
  for (let i = 0; i < 14; i++) {
    if (isMeetingDate(d) && Date.parse(instanceStart(d)) > nowMs) return d
    d = ymd(ymdMs(d) + DAY)
  }
  return d
}

// ---------- Instances ----------

export type InstanceStatus = "scheduled" | "held" | "cancelled"
export const STATUS_LABEL: Record<InstanceStatus, string> = { scheduled: "Scheduled", held: "Held", cancelled: "Cancelled" }

export type Attendance = { email: string; name: string; present: boolean }

export type Instance = {
  id: number
  meetingDate: string
  startsAt: string
  status: InstanceStatus
  attendance: Attendance[]
  agenda: Agenda | null
  agendaGeneratedAt: string | null
  agendaVersion: number
  snapshot: Agenda | null
  snapshotAt: string | null
  cancelledReason: string | null
  /** Agenda and minutes are Google Drive documents; the app only stores their links. */
  agendaDocUrl: string | null
  minutesDocUrl: string | null
}

// ---------- Drive document links ----------

export type DocKind = "agenda" | "minutes"
export const DOC_LABEL: Record<DocKind, string> = { agenda: "Agenda document", minutes: "Minutes document" }

const DRIVE_HOSTS = new Set(["docs.google.com", "drive.google.com"])

/** Agenda and minutes must be Google Drive / Docs links (https only). */
export function driveUrlError(url: unknown): string | null {
  if (typeof url !== "string" || !url.trim()) return "A Google Drive link is required."
  if (url.length > 2000) return "That link is too long."
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return "That isn't a valid link."
  }
  if (u.protocol !== "https:") return "The link must start with https://."
  if (!DRIVE_HOSTS.has(u.hostname)) return "The link must be a Google Drive or Google Docs link (drive.google.com or docs.google.com)."
  return null
}

export type DocLink = { instanceId: number; kind: DocKind; url: string }

export function parseDocLink(body: unknown): Ok<DocLink> | Err {
  if (!body || typeof body !== "object") return { ok: false, error: "Body must be a JSON object." }
  const b = body as Record<string, unknown>
  const instanceId = Number(b.instanceId)
  if (!Number.isInteger(instanceId) || instanceId <= 0) return { ok: false, error: "instanceId is required." }
  if (b.kind !== "agenda" && b.kind !== "minutes") return { ok: false, error: "kind must be agenda or minutes." }
  const bad = driveUrlError(b.url)
  if (bad) return { ok: false, error: bad }
  return { ok: true, value: { instanceId, kind: b.kind, url: String(b.url).trim() } }
}

/** Minutes link belongs to a meeting that has started; agenda link to any non-cancelled meeting. */
export function docLinkError(i: Pick<Instance, "status" | "startsAt">, kind: DocKind, nowMs: number): string | null {
  if (i.status === "cancelled") return "This meeting was cancelled."
  if (kind === "minutes" && nowMs < Date.parse(i.startsAt)) return "Minutes can only be linked once the meeting has started."
  return null
}

const TRANSITIONS: Record<InstanceStatus, InstanceStatus[]> = { scheduled: ["held", "cancelled"], held: [], cancelled: [] }
export const canTransition = (from: InstanceStatus, to: InstanceStatus) => TRANSITIONS[from].includes(to)

/** The "held / due" measure: of the last `n` meetings whose start has passed, how many were held. */
export function heldMeasure(instances: Pick<Instance, "status" | "startsAt">[], nowMs: number, n = 4): { held: number; due: number } {
  const due = instances
    .filter((i) => Date.parse(i.startsAt) <= nowMs && i.status !== "cancelled")
    .sort((a, b) => (a.startsAt < b.startsAt ? 1 : -1))
    .slice(0, n)
  return { held: due.filter((i) => i.status === "held").length, due: due.length }
}

export type AgendaState = "not-generated" | "ready" | "frozen"
export const AGENDA_STATE_LABEL: Record<AgendaState, string> = {
  "not-generated": "Agenda not generated yet",
  ready: "Agenda ready",
  frozen: "Agenda frozen at meeting start",
}

export function agendaState(i: Pick<Instance, "agenda" | "snapshot">): AgendaState {
  if (i.snapshot) return "frozen"
  return i.agenda ? "ready" : "not-generated"
}

/** Agenda may be regenerated only while the meeting is scheduled and hasn't started. */
export const agendaRefreshable = (i: Pick<Instance, "status" | "startsAt" | "snapshot">, nowMs: number) =>
  i.status === "scheduled" && !i.snapshot && nowMs < Date.parse(i.startsAt)

/** Snapshot is due once the meeting has started and none exists yet. */
export const snapshotDue = (i: Pick<Instance, "status" | "startsAt" | "snapshot" | "agenda">, nowMs: number) =>
  !i.snapshot && !!i.agenda && i.status !== "cancelled" && nowMs >= Date.parse(i.startsAt)

// ---------- Agenda ----------

export type SectionKey = "raid" | "escalations" | "actions" | "decisions" | "standing"
export const SECTIONS: { key: SectionKey; title: string; hint: string }[] = [
  { key: "raid", title: "RAID open items", hint: "By owner, overdue first." },
  { key: "escalations", title: "Escalations to Cosmin", hint: "Items escalated to the COO." },
  { key: "actions", title: "Actions due by the meeting", hint: "Open actions due on or before the meeting date." },
  { key: "decisions", title: "Decisions past decide-by", hint: "Pending decisions whose decide-by date has passed." },
  { key: "standing", title: "Standing items", hint: "Pay and NMW exceptions, breaches, TaxAssist status." },
]

export type RaidInput = {
  id: number
  type: string
  title: string
  ownerName: string
  ownerEmail: string
  dueDate: string | null
  state: string
  severity: string
  escalated: boolean
  area?: string | null
  siteName?: string | null
}
export type ActionInput = {
  id: number
  title: string
  ownerName: string
  ownerEmail: string | null
  dueDate: string | null
  status: string
  escalated: boolean
  /** Action-register RAID type: "Action" | "Risk" | "Issue". Risks and Issues are RAID register entries. */
  entryType?: string
  isRisk?: boolean
  priority?: string | null
  area?: string | null
  siteName?: string | null
}
export type DecisionInput = { id: string; title: string; ownerName: string; ownerEmail: string | null; decideBy: string; status: string }
export type StandingInput = { key: string; title: string; summary: string; owner: Person }

export type AgendaInput = {
  meetingDate: string
  generatedAt: string
  raid: RaidInput[]
  actions: ActionInput[]
  decisions: DecisionInput[]
  standing: StandingInput[]
}

export type AgendaItem = {
  /** Stable id Muse quotes back in the minutes, e.g. "raid:12", "action:164". */
  id: string
  section: SectionKey
  title: string
  owner: Person
  /** What the owner updates the meeting on. */
  updatesOn: string
  dueDate: string | null
  daysOverdue: number
  ref: { kind: "raid" | "action" | "decision" | "standing"; id: string }
  /** High / Medium / Low only — no "Critical", no RAG. */
  priority?: string | null
  /** Area and scope, e.g. "Governance · F.AF Cavendish" or "HR · Group". */
  scope?: string | null
}

/** Is this action-register row a RAID register entry (Risk, Assumption, Issue or Dependency)? */
export const isRegisterRaid = (a: Pick<ActionInput, "entryType" | "isRisk">) => isRaidEntry(a)

/** Priority label without "Critical": critical/high → High. */
export function priorityLabel(p: string | null | undefined): string | null {
  const v = (p ?? "").trim().toLowerCase()
  if (v === "critical" || v === "high") return "High"
  if (v === "medium") return "Medium"
  if (v === "low") return "Low"
  return null
}

const scopeLabel = (area: string | null | undefined, site: string | null | undefined) =>
  area || site ? `${area || "General"} · ${site || "Group"}` : null

export type Agenda = {
  meetingDate: string
  generatedAt: string
  items: AgendaItem[]
  byOwner: { owner: Person; itemIds: string[] }[]
  counts: Record<SectionKey, number>
  checksum: string
}

const RAID_TYPE: Record<string, string> = { R: "Risk", A: "Assumption", I: "Issue", D: "Dependency" }
const daysLate = (due: string | null, onDate: string) => (due && due < onDate ? Math.round((ymdMs(onDate) - ymdMs(due)) / DAY) : 0)
const personFor = (name: string, email: string | null): Person => {
  const known = LEADERS.find((p) => p.email === (email ?? "").toLowerCase())
  return known ?? { name: name || "Unassigned", email: (email ?? "").toLowerCase() }
}
const ownerOrCosmin = (p: Person): Person => (p.email ? p : COSMIN)

const RAID_OPEN = new Set(["open", "assessing", "actioning", "decision-pending", "monitoring", "reopened"])
const ACTION_CLOSED = new Set(["closed", "done", "complete", "completed", "cancelled"])

export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`
  return `{${Object.keys(v as object)
    .sort()
    .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
    .join(",")}}`
}

export function buildAgenda(input: AgendaInput): Agenda {
  const on = input.meetingDate
  const items: AgendaItem[] = []
  const sortItems = (a: AgendaItem, b: AgendaItem) =>
    b.daysOverdue - a.daysOverdue || a.owner.name.localeCompare(b.owner.name) || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.id.localeCompare(b.id)

  const raidOpen = input.raid.filter((r) => RAID_OPEN.has(r.state))
  const openActions = input.actions.filter((a) => !ACTION_CLOSED.has(a.status.toLowerCase()))
  const raidUpdatesOn = (late: number, escalated: boolean) =>
    [
      late ? `Progress and a new date (${late} day${late === 1 ? "" : "s"} overdue)` : "Progress against the next action",
      escalated ? "escalated to Cosmin — what Cosmin needs to decide" : null,
    ]
      .filter(Boolean)
      .join("; ")
  // The RAID section mirrors the open RAID register exactly: every live RAID
  // item (escalated or not) plus every open Risk/Issue on the action register.
  // Each appears once; escalation is noted on the item, not moved elsewhere.
  const raidItems: AgendaItem[] = [
    ...raidOpen.map((r): AgendaItem => {
      const late = daysLate(r.dueDate, on)
      return {
        id: `raid:${r.id}`,
        section: "raid",
        title: `${RAID_TYPE[r.type] ?? "Item"} #${r.id}: ${r.title}`,
        owner: ownerOrCosmin(personFor(r.ownerName, r.ownerEmail)),
        updatesOn: raidUpdatesOn(late, r.escalated),
        dueDate: r.dueDate,
        daysOverdue: late,
        ref: { kind: "raid", id: String(r.id) },
        priority: priorityLabel(r.severity),
        scope: scopeLabel(r.area, r.siteName),
      }
    }),
    ...openActions.filter(isRegisterRaid).map((a): AgendaItem => {
      const late = daysLate(a.dueDate, on)
      const kind = raidKind(a) ?? "Risk"
      return {
        id: `raid:action:${a.id}`,
        section: "raid",
        title: `${kind} — Action #${a.id}: ${a.title}`,
        owner: ownerOrCosmin(personFor(a.ownerName, a.ownerEmail)),
        updatesOn: raidUpdatesOn(late, a.escalated),
        dueDate: a.dueDate,
        daysOverdue: late,
        ref: { kind: "action", id: String(a.id) },
        priority: priorityLabel(a.priority),
        scope: scopeLabel(a.area, a.siteName),
      }
    }),
  ]
  // By owner, overdue first: owners with the most-overdue item lead.
  const ownerLead = new Map<string, number>()
  for (const i of raidItems) ownerLead.set(i.owner.email, Math.max(ownerLead.get(i.owner.email) ?? 0, i.daysOverdue))
  raidItems.sort(
    (a, b) =>
      (ownerLead.get(b.owner.email) ?? 0) - (ownerLead.get(a.owner.email) ?? 0) ||
      a.owner.name.localeCompare(b.owner.name) ||
      b.daysOverdue - a.daysOverdue ||
      a.id.localeCompare(b.id),
  )
  items.push(...raidItems)

  const esc: AgendaItem[] = []
  const escUpdatesOn = (late: number) =>
    `Why it was escalated and what Cosmin needs to decide${late ? ` (${late} day${late === 1 ? "" : "s"} overdue)` : ""}`
  // RAID register entries stay in the RAID section (escalation noted there);
  // this section lists escalated plain actions only.
  for (const a of openActions.filter((a) => a.escalated && !isRegisterRaid(a))) {
    const late = daysLate(a.dueDate, on)
    esc.push({
      id: `escalation:action:${a.id}`,
      section: "escalations",
      title: `Action #${a.id}: ${a.title}`,
      owner: ownerOrCosmin(personFor(a.ownerName, a.ownerEmail)),
      updatesOn: escUpdatesOn(late),
      dueDate: a.dueDate,
      daysOverdue: late,
      ref: { kind: "action", id: String(a.id) },
    })
  }
  items.push(...esc.sort(sortItems))

  items.push(
    ...openActions
      .filter((a) => !a.escalated && !isRegisterRaid(a) && a.dueDate && a.dueDate <= on)
      .map(
        (a): AgendaItem => ({
          id: `action:${a.id}`,
          section: "actions",
          title: `Action #${a.id}: ${a.title}`,
          owner: ownerOrCosmin(personFor(a.ownerName, a.ownerEmail)),
          updatesOn: daysLate(a.dueDate, on) ? "Done, or a new date with the reason" : "Confirm it is done by the meeting",
          dueDate: a.dueDate,
          daysOverdue: daysLate(a.dueDate, on),
          ref: { kind: "action", id: String(a.id) },
        }),
      )
      .sort(sortItems),
  )

  items.push(
    ...input.decisions
      .filter((d) => d.status !== "decided" && d.decideBy < on)
      .map(
        (d): AgendaItem => ({
          id: `decision:${d.id}`,
          section: "decisions",
          title: d.title,
          owner: ownerOrCosmin(personFor(d.ownerName, d.ownerEmail)),
          updatesOn: "The decision, or what is blocking it",
          dueDate: d.decideBy,
          daysOverdue: daysLate(d.decideBy, on),
          ref: { kind: "decision", id: d.id },
        }),
      )
      .sort(sortItems),
  )

  items.push(
    ...input.standing.map(
      (s): AgendaItem => ({
        id: `standing:${s.key}`,
        section: "standing",
        title: `${s.title} — ${s.summary}`,
        owner: s.owner,
        updatesOn: "Current position and anything needing a decision",
        dueDate: null,
        daysOverdue: 0,
        ref: { kind: "standing", id: s.key },
      }),
    ),
  )

  const seenRefs = new Set<string>()
  for (let n = 0; n < items.length; n++) {
    const key = `${items[n].ref.kind}:${items[n].ref.id}`
    if (seenRefs.has(key)) items.splice(n--, 1)
    else seenRefs.add(key)
  }

  const owners = new Map<string, { owner: Person; itemIds: string[] }>()
  for (const i of items) {
    const k = i.owner.email || i.owner.name
    owners.set(k, { owner: i.owner, itemIds: [...(owners.get(k)?.itemIds ?? []), i.id] })
  }
  const counts = Object.fromEntries(SECTIONS.map((s) => [s.key, items.filter((i) => i.section === s.key).length])) as Record<SectionKey, number>
  const body = { meetingDate: on, items, counts }
  return {
    meetingDate: on,
    generatedAt: input.generatedAt,
    items,
    byOwner: [...owners.values()].sort((a, b) => b.itemIds.length - a.itemIds.length || a.owner.name.localeCompare(b.owner.name)),
    counts,
    checksum: createHash("sha256").update(canonical(body)).digest("hex").slice(0, 16),
  }
}

/** Same content (ignoring generatedAt) → same checksum; refresh only bumps the version on change. */
export const agendaChanged = (prev: Agenda | null, next: Agenda) => !prev || prev.checksum !== next.checksum

// ---------- Pre-meeting pack ----------

export type StateOfPlay = {
  overdueByOwner: { owner: Person; overdue: number }[]
  totalOverdue: number
  decisionsWaiting: number
  escalations: number
  items: number
}

export function stateOfPlay(a: Agenda): StateOfPlay {
  const overdue = new Map<string, { owner: Person; overdue: number }>()
  const seen = new Set<string>()
  for (const i of a.items) {
    if (i.section === "escalations" || !i.daysOverdue) continue
    const key = `${i.ref.kind}:${i.ref.id}`
    if (seen.has(key)) continue
    seen.add(key)
    const k = i.owner.email || i.owner.name
    overdue.set(k, { owner: i.owner, overdue: (overdue.get(k)?.overdue ?? 0) + 1 })
  }
  const rows = [...overdue.values()].sort((x, y) => y.overdue - x.overdue || x.owner.name.localeCompare(y.owner.name))
  return {
    overdueByOwner: rows,
    totalOverdue: rows.reduce((s, r) => s + r.overdue, 0),
    decisionsWaiting: a.counts.decisions,
    escalations: a.counts.escalations,
    items: a.items.length,
  }
}

/** Plain-text agenda pack for Cosmin's Muse to distribute (the app itself sends nothing). */
export function agendaMarkdown(i: Pick<Instance, "id" | "startsAt" | "agendaVersion">, a: Agenda): string {
  const sop = stateOfPlay(a)
  const lines = [
    `# ${SERIES.title} — ${fmtUk(i.startsAt)}`,
    "",
    `Chair: ${SERIES.chair.name}. Attendees: ${SERIES.attendees.map((p) => p.name).join(", ")}.`,
    `Agenda version ${i.agendaVersion}, generated ${fmtUk(a.generatedAt)} from live app data (meeting #${i.id}, checksum ${a.checksum}).`,
    "",
    "## State of play",
    `- Overdue items: ${sop.totalOverdue}${sop.overdueByOwner.length ? ` (${sop.overdueByOwner.map((r) => `${r.owner.name} ${r.overdue}`).join(", ")})` : ""}`,
    `- Decisions waiting past decide-by: ${sop.decisionsWaiting}`,
    `- Escalations to Cosmin: ${sop.escalations}`,
    "",
  ]
  for (const s of SECTIONS) {
    const list = a.items.filter((x) => x.section === s.key)
    lines.push(`## ${s.title} (${list.length})`)
    if (!list.length) lines.push("- Nothing this week.")
    for (const x of list)
      lines.push(`- [${x.id}] ${x.title} — owner ${x.owner.name}; updates on: ${x.updatesOn}${x.dueDate ? `; due ${x.dueDate}` : ""}${x.daysOverdue ? ` (${x.daysOverdue} days overdue)` : ""}`)
    lines.push("")
  }
  lines.push("## Who updates on what")
  for (const o of a.byOwner) lines.push(`- ${o.owner.name}: ${o.itemIds.join(", ")}`)
  return lines.join("\n")
}

// ---------- Minutes (Muse intake) ----------

export const MINUTES_SOURCES = {
  "cosmin-muse": { label: "Cosmin's Muse", env: "RAID_INTAKE_SECRET_COSMIN_MUSE" },
  "mario-muse": { label: "Mario's Muse", env: "RAID_INTAKE_SECRET_MARIO_MUSE" },
} as const
export type MinutesSource = keyof typeof MINUTES_SOURCES
export const isMinutesSource = (s: unknown): s is MinutesSource => typeof s === "string" && s in MINUTES_SOURCES

/** Muse reading the agenda: Cosmin's Muse (distribution owner) and Martin's Muse. */
export const AGENDA_READERS = {
  "cosmin-muse": { label: "Cosmin's Muse", env: "RAID_INTAKE_SECRET_COSMIN_MUSE" },
  "martin-muse": { label: "Martin's Muse", env: "RAID_INTAKE_SECRET_MARTIN_MUSE" },
} as const
export type AgendaReader = keyof typeof AGENDA_READERS
export const isAgendaReader = (s: unknown): s is AgendaReader => typeof s === "string" && s in AGENDA_READERS

export const VIA = "via meeting minutes (Muse intake)"

export type MinutesAction = { actionId?: number; title: string; ownerEmail: string; dueDate: string; close?: boolean; note?: string }
export type MinutesRaid = { itemId: number; change: "updated" | "escalated" | "closed"; note: string; evidence?: string }
export type MinutesOutcome = {
  agendaItemId: string | null
  outcome: "discussed" | "decision" | "action" | "raid"
  note?: string
  decision?: string
  action?: MinutesAction
  raid?: MinutesRaid
}
export type Minutes = { instanceId: number; submissionId: string; minutesDocUrl: string; attendance: { email: string; present: boolean }[]; outcomes: MinutesOutcome[] }

type Ok<T> = { ok: true; value: T }
type Err = { ok: false; error: string }

const str = (v: unknown, max = 2000) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null)

/** SMART-enough action wording: starts with a verb-like word, 4+ words, no vague fillers. */
export function smartActionError(title: string): string | null {
  const words = title.trim().split(/\s+/)
  if (words.length < 4) return "Action wording must be specific (at least four words)."
  if (/^(look into|think about|consider|discuss|tbc|tbd)\b/i.test(title.trim())) return "Action wording must say what will be done, not 'look into' or 'discuss'."
  return null
}

export function parseMinutes(body: unknown): Ok<Minutes> | Err {
  if (!body || typeof body !== "object") return { ok: false, error: "Body must be a JSON object." }
  const b = body as Record<string, unknown>
  const instanceId = Number(b.instanceId)
  if (!Number.isInteger(instanceId) || instanceId <= 0) return { ok: false, error: "instanceId is required." }
  const submissionId = str(b.submissionId, 120)
  if (!submissionId) return { ok: false, error: "submissionId is required (used for idempotency)." }
  if (!Array.isArray(b.attendance) || !b.attendance.length) return { ok: false, error: "attendance is required." }
  const attendance: Minutes["attendance"] = []
  for (const a of b.attendance as Record<string, unknown>[]) {
    const email = str(a?.email, 200)?.toLowerCase()
    if (!email || !isLeaderEmail(email)) return { ok: false, error: `attendance: ${String(a?.email)} is not one of the five leaders.` }
    attendance.push({ email, present: a.present === true })
  }
  if (!Array.isArray(b.outcomes)) return { ok: false, error: "outcomes must be an array." }
  const outcomes: MinutesOutcome[] = []
  for (const [n, raw] of (b.outcomes as Record<string, unknown>[]).entries()) {
    const at = `outcomes[${n}]`
    const kind = raw?.outcome
    if (kind !== "discussed" && kind !== "decision" && kind !== "action" && kind !== "raid") return { ok: false, error: `${at}: outcome must be discussed, decision, action or raid.` }
    const o: MinutesOutcome = { agendaItemId: str(raw.agendaItemId, 120), outcome: kind, note: str(raw.note) ?? undefined }
    if (kind === "decision") {
      const d = str(raw.decision)
      if (!d) return { ok: false, error: `${at}: decision text is required.` }
      o.decision = d
    }
    if (kind === "action") {
      const a = (raw.action ?? {}) as Record<string, unknown>
      const title = str(a.title, 160)
      const ownerEmail = str(a.ownerEmail, 200)?.toLowerCase()
      const dueDate = a.dueDate
      if (!title) return { ok: false, error: `${at}: action.title is required.` }
      const smart = a.close === true ? null : smartActionError(title)
      if (smart) return { ok: false, error: `${at}: ${smart}` }
      if (!ownerEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ownerEmail)) return { ok: false, error: `${at}: action.ownerEmail is required.` }
      if (!isYmd(dueDate)) return { ok: false, error: `${at}: action.dueDate must be YYYY-MM-DD.` }
      const actionId = a.actionId == null ? undefined : Number(a.actionId)
      if (actionId !== undefined && (!Number.isInteger(actionId) || actionId <= 0)) return { ok: false, error: `${at}: action.actionId is invalid.` }
      if (a.close === true && actionId === undefined) return { ok: false, error: `${at}: closing an action needs action.actionId.` }
      o.action = { actionId, title, ownerEmail, dueDate, close: a.close === true, note: str(a.note) ?? undefined }
    }
    if (kind === "raid") {
      const r = (raw.raid ?? {}) as Record<string, unknown>
      const itemId = Number(r.itemId)
      if (!Number.isInteger(itemId) || itemId <= 0) return { ok: false, error: `${at}: raid.itemId is required.` }
      if (r.change !== "updated" && r.change !== "escalated" && r.change !== "closed") return { ok: false, error: `${at}: raid.change must be updated, escalated or closed.` }
      const note = str(r.note)
      if (!note) return { ok: false, error: `${at}: raid.note is required.` }
      const evidence = str(r.evidence) ?? undefined
      if (r.change === "closed" && !evidence) return { ok: false, error: `${at}: closing a RAID item needs evidence.` }
      o.raid = { itemId, change: r.change, note, evidence }
    }
    outcomes.push(o)
  }
  const docBad = driveUrlError(b.minutesDocUrl)
  if (docBad) return { ok: false, error: `minutesDocUrl: ${docBad} The minutes document lives in Google Drive; send its link.` }
  return { ok: true, value: { instanceId, submissionId, minutesDocUrl: String(b.minutesDocUrl).trim(), attendance, outcomes } }
}

export type PlannedChange =
  | { kind: "attendance"; present: string[]; absent: string[] }
  | { kind: "decision"; agendaItemId: string | null; text: string }
  | { kind: "action-create"; agendaItemId: string | null; title: string; ownerEmail: string; dueDate: string }
  | { kind: "action-update"; agendaItemId: string | null; actionId: number; title: string; ownerEmail: string; dueDate: string }
  | { kind: "action-close"; agendaItemId: string | null; actionId: number; note: string }
  | { kind: "raid-update"; agendaItemId: string | null; itemId: number; note: string }
  | { kind: "raid-escalate"; agendaItemId: string | null; itemId: number; note: string; routeTo: string }
  | { kind: "raid-close"; agendaItemId: string | null; itemId: number; note: string; evidence: string }
  | { kind: "discussed"; agendaItemId: string | null; note: string | null }

export type PlanContext = { instance: Pick<Instance, "status" | "agenda" | "snapshot" | "meetingDate">; raidIds: Set<number>; actionIds: Set<number> }

/** Validates minutes against the meeting and turns them into concrete changes. */
export function planMinutes(m: Minutes, ctx: PlanContext): Ok<PlannedChange[]> | Err {
  if (ctx.instance.status === "cancelled") return { ok: false, error: "This meeting was cancelled; minutes can't be applied." }
  const agenda = ctx.instance.snapshot ?? ctx.instance.agenda
  const known = new Set(agenda?.items.map((i) => i.id) ?? [])
  const present = new Set(m.attendance.filter((a) => a.present).map((a) => a.email))
  if (!present.size) return { ok: false, error: "At least one leader must be marked present." }
  const changes: PlannedChange[] = [
    { kind: "attendance", present: LEADERS.filter((p) => present.has(p.email)).map((p) => p.email), absent: LEADERS.filter((p) => !present.has(p.email)).map((p) => p.email) },
  ]
  for (const [n, o] of m.outcomes.entries()) {
    const at = `outcomes[${n}]`
    if (o.agendaItemId && !known.has(o.agendaItemId)) return { ok: false, error: `${at}: agenda item ${o.agendaItemId} isn't on this meeting's agenda.` }
    const ai = o.agendaItemId
    if (o.outcome === "discussed") changes.push({ kind: "discussed", agendaItemId: ai, note: o.note ?? null })
    if (o.outcome === "decision") changes.push({ kind: "decision", agendaItemId: ai, text: o.decision! })
    if (o.outcome === "action") {
      const a = o.action!
      if (a.actionId !== undefined && !ctx.actionIds.has(a.actionId)) return { ok: false, error: `${at}: action #${a.actionId} doesn't exist.` }
      if (!a.close && a.dueDate < ctx.instance.meetingDate) return { ok: false, error: `${at}: due date can't be before the meeting.` }
      if (a.close) changes.push({ kind: "action-close", agendaItemId: ai, actionId: a.actionId!, note: a.note ?? "Closed in the meeting" })
      else if (a.actionId !== undefined) changes.push({ kind: "action-update", agendaItemId: ai, actionId: a.actionId, title: a.title, ownerEmail: a.ownerEmail, dueDate: a.dueDate })
      else changes.push({ kind: "action-create", agendaItemId: ai, title: a.title, ownerEmail: a.ownerEmail, dueDate: a.dueDate })
    }
    if (o.outcome === "raid") {
      const r = o.raid!
      if (!ctx.raidIds.has(r.itemId)) return { ok: false, error: `${at}: RAID item #${r.itemId} doesn't exist.` }
      if (r.change === "updated") changes.push({ kind: "raid-update", agendaItemId: ai, itemId: r.itemId, note: r.note })
      if (r.change === "escalated") changes.push({ kind: "raid-escalate", agendaItemId: ai, itemId: r.itemId, note: r.note, routeTo: ESCALATE_TO.email })
      if (r.change === "closed") changes.push({ kind: "raid-close", agendaItemId: ai, itemId: r.itemId, note: r.note, evidence: r.evidence! })
    }
  }
  return { ok: true, value: changes }
}

/** Words the leaders asked never to see in this feature. */
export const BANNED_WORDING = /\b(rag|red|amber|green|critical)\b/i
