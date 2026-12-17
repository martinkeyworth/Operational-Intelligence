// Stage 11 weekly RAID meeting. Pure, client-safe and tested. The agenda is derived from
// the RAID log, minutes are kept as captured, and nothing in the minutes changes a RAID
// item until the chair confirms that specific outcome (which runs the normal RAID rules).

import type { RuleUser } from "../access-rules"
import { AREA_OWNERS, FEED_AREAS, type FeedArea } from "../feeds/registry-shared"
import {
  CEO,
  COO,
  RAID_TYPES,
  REASON_LABEL,
  TYPE_LABEL,
  canSeeItem,
  canSeeRaid,
  closeItem,
  dayMs,
  daysOverdue,
  dedupeDecision,
  escalationFor,
  findDuplicates,
  isLive,
  isoDay,
  needsRetest,
  normaliseTitle,
  recordDecision,
  recordRetest,
  validateDraft,
  type Level,
  type RaidDraft,
  type RaidItem,
  type RaidRetest,
  type RaidType,
  type Result,
} from "./raid-shared"

// --- calendar ------------------------------------------------------------------

/** The meeting is held on the Tuesday of each Monday-starting week (UTC days). */
export const MEETING_WEEKDAY_OFFSET = 1
/** Minutes must be captured within this many days of the meeting. */
export const MINUTES_GRACE_DAYS = 2

const ISO = /^\d{4}-\d{2}-\d{2}$/
const isDate = (s: unknown): s is string => typeof s === "string" && ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
const blank = (s: unknown) => typeof s !== "string" || s.trim().length === 0
const dayStart = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const addDays = (iso: string, n: number) => isoDay(dayStart(iso) + n * dayMs)

/** Monday of the week containing `ms`. */
export function weekOf(ms: number): string {
  const d = new Date(dayStart(isoDay(ms)))
  const back = (d.getUTCDay() + 6) % 7
  return isoDay(d.getTime() - back * dayMs)
}
export const meetingDateFor = (week: string) => addDays(week, MEETING_WEEKDAY_OFFSET)

// --- agenda --------------------------------------------------------------------

export type AgendaKey = "overdue" | "escalations" | "decisions" | "due-soon" | "gaps" | "duplicates" | "new" | "owner-updates"

export const AGENDA_SECTIONS: { key: AgendaKey; title: string; hint: string }[] = [
  { key: "overdue", title: "Overdue items, retests and reviews", hint: "Past their due, review or retest date." },
  { key: "escalations", title: "Escalations", hint: "Owner to Cosmin to Martin, with the reason and how long it's been." },
  { key: "decisions", title: "Decisions needed", hint: "The decision, who makes it and by when." },
  { key: "due-soon", title: "Due before the next meeting", hint: "Due, review, retest or decision dates before next week's meeting." },
  { key: "gaps", title: "Undated items and zero-count checks", hint: "Missing dates, and areas, owners or types with nothing logged to confirm." },
  { key: "duplicates", title: "Possible duplicates", hint: "Merge or dismiss." },
  { key: "new", title: "Raised since the last meeting", hint: "New items since the previous meeting." },
  { key: "owner-updates", title: "Owner updates", hint: "Each owner's items, what changed and what they must update." },
]

export type OwnerUpdateLine = { itemId: number; ref: string; title: string; changes: string[]; mustUpdate: string | null }

export type AgendaEntry = {
  key: string
  itemId: number | null
  ref: string | null
  title: string
  area: FeedArea | null
  owner: string | null
  ownerEmail: string | null
  detail: string
  ageDays: number | null
  lines?: OwnerUpdateLine[]
}

export type AgendaSection = { key: AgendaKey; title: string; entries: AgendaEntry[] }

export type Agenda = {
  weekOf: string
  meetingDate: string
  nextMeeting: string
  since: string
  asOf: string
  source: string
  sections: AgendaSection[]
  counts: Record<AgendaKey, number>
  checksum: string
  filtered?: boolean
}

export type AgendaInput = {
  nowMs: number
  weekOf: string
  /** When the previous meeting was held (ISO timestamp). Falls back to 7 days before this meeting. */
  lastHeldAt: string | null
  source: string
  /** Duplicate pairs ("lowId:highId") already dismissed in an earlier meeting. */
  dismissedPairs?: string[]
}

const entryOf = (section: AgendaKey, i: RaidItem, detail: string, ageDays: number | null): AgendaEntry => ({
  key: `${section}:${i.ref}`,
  itemId: i.id,
  ref: i.ref,
  title: i.title,
  area: i.area,
  owner: i.ownerName,
  ownerEmail: i.ownerEmail.toLowerCase(),
  detail,
  ageDays,
})

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`

/** Days since the oldest late date on an item, or since it was raised. */
function escalationAge(i: RaidItem, nowMs: number) {
  const late = Math.max(
    daysOverdue(i.reviewDate, nowMs),
    daysOverdue(i.dueDate, nowMs),
    daysOverdue(i.nextRetestDate, nowMs),
    i.decision.needed && !i.decisions.length ? daysOverdue(i.decision.byDate, nowMs) : 0,
  )
  return late > 0 ? late : Math.max(0, Math.floor((dayStart(isoDay(nowMs)) - dayStart(i.createdAt.slice(0, 10))) / dayMs))
}

/**
 * Builds the standard agenda from the log. The section order is fixed, every section is
 * present even when empty, and nothing on it is typed in by hand.
 */
export function generateAgenda(items: RaidItem[], input: AgendaInput): Agenda {
  const { nowMs, source } = input
  const today = isoDay(nowMs)
  const meetingDate = meetingDateFor(input.weekOf)
  const nextMeeting = addDays(meetingDate, 7)
  const since = input.lastHeldAt ?? new Date(dayStart(meetingDate) - 7 * dayMs).toISOString()
  const live = items.filter(isLive).sort((a, b) => a.id - b.id)
  const dismissed = new Set(input.dismissedPairs ?? [])

  const overdue: AgendaEntry[] = []
  for (const i of live) {
    const parts: string[] = []
    const due = daysOverdue(i.dueDate, nowMs)
    const review = daysOverdue(i.reviewDate, nowMs)
    const retest = needsRetest(i.type) ? daysOverdue(i.nextRetestDate, nowMs) : 0
    if (due) parts.push(`due ${plural(due, "day")} ago`)
    if (review) parts.push(`review ${plural(review, "day")} overdue`)
    if (retest) parts.push(`retest ${plural(retest, "day")} overdue`)
    if (parts.length) overdue.push(entryOf("overdue", i, parts.join("; "), Math.max(due, review, retest)))
  }

  const escalations: AgendaEntry[] = []
  for (const i of live) {
    const e = escalationFor(i, nowMs)
    if (!e.level) continue
    const route = e.level === 2 ? `${i.ownerName} -> ${COO.name} -> ${CEO.name}` : `${i.ownerName} -> ${COO.name}`
    const age = escalationAge(i, nowMs)
    escalations.push(entryOf("escalations", i, `${route}. ${e.reasons.map((r) => REASON_LABEL[r]).join(", ")}. ${plural(age, "day")} old.`, age))
  }

  const decisions: AgendaEntry[] = []
  for (const i of live) {
    if (!i.decision.needed || i.decisions.length) continue
    const late = daysOverdue(i.decision.byDate, nowMs)
    decisions.push(entryOf("decisions", i, `${i.decision.what}. Decision-maker: ${i.decision.by}. Needed by ${i.decision.byDate}${late ? ` (${plural(late, "day")} late)` : ""}.`, late))
  }

  const dueSoon: AgendaEntry[] = []
  for (const i of live) {
    const dates: [string, string | null][] = [
      ["due", i.dueDate],
      ["review", i.reviewDate],
      ["retest", needsRetest(i.type) ? i.nextRetestDate : null],
      ["decision", i.decision.needed && !i.decisions.length ? i.decision.byDate : null],
    ]
    const hits = dates.filter(([, v]) => isDate(v) && v >= today && v < nextMeeting).map(([k, v]) => `${k} ${v}`)
    if (hits.length) dueSoon.push(entryOf("due-soon", i, hits.join("; "), null))
  }

  const gaps: AgendaEntry[] = []
  for (const i of live) {
    const missing: string[] = []
    if (!isDate(i.dueDate)) missing.push("due date")
    if (!isDate(i.reviewDate)) missing.push("review date")
    if (needsRetest(i.type) && !i.nextRetestDate) missing.push("retest date")
    if (i.decision.needed && !isDate(i.decision.byDate)) missing.push("decision date")
    if (missing.length) gaps.push(entryOf("gaps", i, `Missing ${missing.join(", ")}.`, null))
  }
  const zero = (key: string, title: string, area: FeedArea | null, detail: string): AgendaEntry => ({
    key: `gaps:${key}`,
    itemId: null,
    ref: null,
    title,
    area,
    owner: area ? AREA_OWNERS[area].name : null,
    ownerEmail: area ? AREA_OWNERS[area].email : null,
    detail,
    ageDays: null,
  })
  for (const area of FEED_AREAS) {
    const o = AREA_OWNERS[area]
    if (!live.some((i) => i.area === area && i.type === "R")) gaps.push(zero(`zero-risks-${area}`, `No live risks in ${o.label}`, area, `Confirm with ${o.name} that ${o.label} really has no risks.`))
    if (!live.some((i) => i.ownerEmail.toLowerCase() === o.email)) gaps.push(zero(`zero-owner-${area}`, `${o.name} owns no live items`, area, `Confirm ${o.name} has nothing open, or assign the items they should own.`))
  }
  for (const t of RAID_TYPES) {
    if (!live.some((i) => i.type === t)) gaps.push(zero(`zero-type-${t}`, `No live ${TYPE_LABEL[t].toLowerCase()}s`, null, `Confirm there are genuinely no open ${TYPE_LABEL[t].toLowerCase()}s.`))
  }

  const duplicates: AgendaEntry[] = []
  const seen = new Set<string>()
  for (const i of live) {
    const others = live.filter((x) => x.id !== i.id)
    for (const m of findDuplicates(i, others)) {
      const pair = `${Math.min(i.id, m.id)}:${Math.max(i.id, m.id)}`
      if (seen.has(pair) || dismissed.has(pair)) continue
      seen.add(pair)
      duplicates.push({ ...entryOf("duplicates", i, `Possible duplicate of ${m.ref} (${m.why.toLowerCase()}). Merge or dismiss.`, null), key: `duplicates:${pair}` })
    }
  }

  const fresh = items
    .filter((i) => i.state !== "merged" && i.createdAt > since)
    .sort((a, b) => a.id - b.id)
    .map((i) => entryOf("new", i, `${TYPE_LABEL[i.type]} raised ${i.createdAt.slice(0, 10)} by ${i.history[0]?.actor ?? "unknown"}.`, null))

  const owners: AgendaEntry[] = FEED_AREAS.map((area) => {
    const o = AREA_OWNERS[area]
    const mine = live.filter((i) => i.ownerEmail.toLowerCase() === o.email)
    const lines: OwnerUpdateLine[] = mine.map((i) => {
      const changes = i.history.filter((h) => h.at > since).map((h) => `${h.kind}: ${h.reason}`)
      const late = daysOverdue(i.dueDate, nowMs) || daysOverdue(i.reviewDate, nowMs) || daysOverdue(i.nextRetestDate, nowMs)
      const mustUpdate = late
        ? "Overdue: update progress and dates."
        : !changes.length
          ? "No update since the last meeting: give a progress update."
          : null
      return { itemId: i.id, ref: i.ref, title: i.title, changes, mustUpdate }
    })
    const toUpdate = lines.filter((l) => l.mustUpdate).length
    return {
      key: `owner-updates:${area}`,
      itemId: null,
      ref: null,
      title: `${o.name} (${o.label})`,
      area,
      owner: o.name,
      ownerEmail: o.email,
      detail: `${plural(mine.length, "live item")}, ${plural(lines.reduce((n, l) => n + l.changes.length, 0), "change")} since the last meeting, ${toUpdate} to update.`,
      ageDays: null,
      lines,
    }
  })

  const byKey: Record<AgendaKey, AgendaEntry[]> = {
    overdue,
    escalations,
    decisions,
    "due-soon": dueSoon,
    gaps,
    duplicates,
    new: fresh,
    "owner-updates": owners,
  }
  const sections = AGENDA_SECTIONS.map((s) => ({ key: s.key, title: s.title, entries: byKey[s.key] }))
  const counts = Object.fromEntries(sections.map((s) => [s.key, s.entries.length])) as Record<AgendaKey, number>
  const body = { weekOf: input.weekOf, meetingDate, nextMeeting, since, asOf: new Date(nowMs).toISOString(), source, sections, counts }
  return { ...body, checksum: agendaChecksum(body) }
}

// --- snapshot immutability -----------------------------------------------------

/** Key-order-independent JSON, so the checksum survives a jsonb round trip. */
export function canonical(v: unknown): string {
  if (v === undefined) return "null"
  if (v === null || typeof v !== "object") return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(",")}}`
}

function fnv1a(s: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, "0")
}

export function agendaChecksum(a: Omit<Agenda, "checksum" | "filtered"> & { checksum?: string; filtered?: boolean }): string {
  const { checksum: _c, filtered: _f, ...body } = a
  return fnv1a(canonical(body))
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v as object)) deepFreeze((v as Record<string, unknown>)[k])
  }
  return v
}

/** The frozen copy stored on the meeting. Later changes to the log never alter it. */
export const snapshotAgenda = (a: Agenda): Agenda => deepFreeze(JSON.parse(JSON.stringify(a)) as Agenda)
export const verifySnapshot = (a: Agenda) => agendaChecksum(a) === a.checksum

// --- meeting record + minutes ----------------------------------------------------

export type Person = { name: string; email: string }
export type MinutesSource = "muse-paste" | "muse-import" | "typed"
export type MinutesCapture = { id: number; text: string; source: MinutesSource; fileName: string | null; capturedBy: string; capturedAt: string }

export type OutcomeKind = "decision" | "action" | "new-item" | "closure" | "retest"
export type OutcomeStatus = "proposed" | "confirmed" | "rejected" | "duplicate"
export const OUTCOME_LABEL: Record<OutcomeKind, string> = { decision: "Decision", action: "Action", "new-item": "New item", closure: "Closure", retest: "Retest" }

export type Outcome = {
  id: string
  kind: OutcomeKind
  minutesId: number
  line: number
  raw: string
  ref: string | null
  fields: Record<string, string>
  status: OutcomeStatus
  resolvedBy: string | null
  resolvedAt: string | null
  note: string | null
  resultRef: string | null
}

export type RaidMeeting = {
  id: number
  weekOf: string
  meetingDate: string
  heldAt: string | null
  chair: Person
  attendees: Person[]
  apologies: Person[]
  agenda: Agenda | null
  agendaFrozenBy: string | null
  minutes: MinutesCapture[]
  outcomes: Outcome[]
  dismissedDuplicates: string[]
  synthetic?: boolean
}

export const CHAIR: Person = { name: COO.name, email: COO.email }

/**
 * Line grammar for outcomes in the minutes (case-insensitive, bullets allowed, fields
 * separated by "|"). Everything else stays as notes in the original text.
 *   DECISION: <ref> | <decision-maker> | <date> | <decision> | <rationale> [| option; option]
 *   ACTION:   <ref> | <owner> | <due date> | <action>
 *   NEW:      <R|A|I|D> | <area> | <owner> | <title> [| next action] [| linked project]
 *   CLOSE:    <ref> | <evidence> | <residual> [| pass|fail|changed]
 *   RETEST:   <ref> | <pass|fail|changed> | <evidence>
 */
export const MINUTES_GRAMMAR = [
  "DECISION: I-003 | Cosmin | 2026-12-15 | Replace the terminal | Provider can't repair within a week",
  "ACTION: R-001 | Luke | 2026-12-22 | Confirm New Year cover with each site manager",
  "NEW: R | training | Ravi | Assessor sickness delays January sign-offs",
  "CLOSE: R-006 | Heads of terms received | Low: rent up 4% | pass",
  "RETEST: A-002 | fail | Review count still flat",
]

const LINE = /^\s*(?:[-*\u2022]\s*)?(decision|action|new(?:\s+(?:risk|issue|item|assumption|dependency))?|close|closure|retest)\s*[:\-]\s*(.+)$/i
const REF = /^[RAID]-\d{3,}$/

export const outcomeSignature = (o: Pick<Outcome, "kind" | "ref" | "fields">) =>
  `${o.kind}|${o.ref ?? ""}|${normaliseTitle(o.fields.decision ?? o.fields.text ?? o.fields.title ?? o.fields.evidence ?? "")}`

/** Reads proposals out of captured minutes. Proposals only: nothing is applied. */
export function extractOutcomes(text: string, minutesId: number): Outcome[] {
  const out: Outcome[] = []
  text.split(/\r?\n/).forEach((raw, idx) => {
    const m = LINE.exec(raw)
    if (!m) return
    const word = m[1].toLowerCase()
    const f = m[2].split("|").map((x) => x.trim())
    const ref = REF.test((f[0] ?? "").toUpperCase()) ? f[0].toUpperCase() : null
    let kind: OutcomeKind
    let fields: Record<string, string>
    if (word === "decision") {
      kind = "decision"
      fields = { decisionMaker: f[1] ?? "", date: f[2] ?? "", decision: f[3] ?? "", rationale: f[4] ?? "", options: f[5] ?? "" }
    } else if (word === "action") {
      kind = "action"
      fields = { owner: f[1] ?? "", due: f[2] ?? "", text: f[3] ?? "" }
    } else if (word.startsWith("new")) {
      kind = "new-item"
      const implied = word.split(/\s+/)[1]
      const typeWord = implied ?? f[0] ?? ""
      const shift = implied ? 0 : 1
      fields = { type: typeWord, area: f[shift] ?? "", owner: f[shift + 1] ?? "", title: f[shift + 2] ?? "", nextAction: f[shift + 3] ?? "", project: f[shift + 4] ?? "" }
    } else if (word === "retest") {
      kind = "retest"
      fields = { result: (f[1] ?? "").toLowerCase(), evidence: f[2] ?? "" }
    } else {
      kind = "closure"
      fields = { evidence: f[1] ?? "", residual: f[2] ?? "", retestOutcome: (f[3] ?? "").toLowerCase() }
    }
    out.push({
      id: `${minutesId}:${idx + 1}`,
      kind,
      minutesId,
      line: idx + 1,
      raw: raw.trim(),
      ref: kind === "new-item" ? null : ref,
      fields,
      status: "proposed",
      resolvedBy: null,
      resolvedAt: null,
      note: null,
      resultRef: null,
    })
  })
  return out
}

/** Adds fresh proposals; repeats of an existing proposal (any status but rejected) arrive as duplicates. */
export function addProposals(existing: Outcome[], incoming: Outcome[]): Outcome[] {
  const sigs = new Map(existing.filter((o) => o.status !== "rejected").map((o) => [outcomeSignature(o), o.id]))
  const added = incoming.map((o) => {
    const prior = sigs.get(outcomeSignature(o))
    if (prior) return { ...o, status: "duplicate" as const, note: `Repeats outcome ${prior}.` }
    sigs.set(outcomeSignature(o), o.id)
    return o
  })
  return [...existing, ...added]
}

/** Minutes are append-only: a new capture never edits or replaces an earlier one. */
export function captureMinutes(
  meeting: RaidMeeting,
  c: { text: string; source: MinutesSource; fileName: string | null; capturedBy: string },
  nowMs: number,
): Result<{ meeting: RaidMeeting; capture: MinutesCapture; proposals: Outcome[] }> {
  if (!meeting.heldAt) return { ok: false, error: "Record the meeting as held (attendance) before capturing minutes." }
  if (blank(c.text)) return { ok: false, error: "Paste or import the minutes text." }
  if (c.text.length > 100_000) return { ok: false, error: "Minutes are too long (100,000 characters max)." }
  if (blank(c.capturedBy)) return { ok: false, error: "A named person must capture the minutes." }
  if (!["muse-paste", "muse-import", "typed"].includes(c.source)) return { ok: false, error: "Say where the minutes came from." }
  const id = Math.max(0, ...meeting.minutes.map((m) => m.id)) + 1
  const capture: MinutesCapture = { id, text: c.text, source: c.source, fileName: c.fileName, capturedBy: c.capturedBy, capturedAt: new Date(nowMs).toISOString() }
  const proposals = extractOutcomes(c.text, id)
  const outcomes = addProposals(meeting.outcomes, proposals)
  return { ok: true, value: { meeting: { ...meeting, minutes: [...meeting.minutes, capture], outcomes }, capture, proposals: outcomes.slice(meeting.outcomes.length) } }
}

export function recordAttendance(
  meeting: RaidMeeting,
  a: { heldOn: string; attendees: Person[]; apologies: Person[] },
  nowMs: number,
): Result<RaidMeeting> {
  if (!isDate(a.heldOn)) return { ok: false, error: "Give the date the meeting was held." }
  if (a.heldOn > isoDay(nowMs)) return { ok: false, error: "The meeting can't be recorded as held in the future." }
  if (a.heldOn < meeting.weekOf) return { ok: false, error: "That date is before this meeting's week." }
  if (!meeting.agenda) return { ok: false, error: "Freeze the agenda before recording the meeting." }
  if (!a.attendees.length) return { ok: false, error: "List who attended." }
  const both = a.attendees.filter((p) => a.apologies.some((q) => q.email === p.email))
  if (both.length) return { ok: false, error: `${both[0].name} can't be both present and on apologies.` }
  return { ok: true, value: { ...meeting, heldAt: `${a.heldOn}T${meeting.heldAt?.slice(11) ?? "09:00:00.000Z"}`, attendees: a.attendees, apologies: a.apologies } }
}

// --- confirming outcomes into the log -------------------------------------------

export type Confirmation = { outcome: Outcome; before: RaidItem | null; after: RaidItem | null; draft: RaidDraft | null }

const TYPE_WORDS: Record<string, RaidType> = { r: "R", risk: "R", a: "A", assumption: "A", i: "I", issue: "I", item: "I", d: "D", dependency: "D" }

function ownerFor(name: string, area: FeedArea) {
  const byName = Object.values(AREA_OWNERS).find((o) => o.name.toLowerCase() === name.trim().toLowerCase())
  return byName ?? AREA_OWNERS[area]
}

export function draftFromOutcome(o: Outcome, meeting: RaidMeeting): Partial<RaidDraft> {
  const f = o.fields
  const area = (FEED_AREAS.find((a) => a === f.area.toLowerCase()) ?? f.area) as FeedArea
  const type = TYPE_WORDS[f.type.trim().toLowerCase()]
  const owner = FEED_AREAS.includes(area) ? ownerFor(f.owner, area) : { name: f.owner, email: "" }
  const sev: Level = "medium"
  return {
    type,
    title: f.title,
    description: `Raised at the RAID meeting w/c ${meeting.weekOf} (minutes line ${o.line}): ${o.raw}`,
    ownerName: owner.name,
    ownerEmail: owner.email,
    area,
    siteId: null,
    impact: sev,
    severity: sev,
    likelihood: type === "R" ? sev : null,
    dueDate: addDays(meeting.meetingDate, 14),
    reviewDate: addDays(meeting.meetingDate, 7),
    source: { kind: "meeting", detail: `RAID meeting w/c ${meeting.weekOf}, minutes line ${o.line}` },
    links: { project: f.project || null, kpiKey: null, personId: null },
    nextAction: f.nextAction || "Assess and set owner actions before the next RAID meeting",
    decision: { needed: false },
  }
}

const resolved = (o: Outcome, status: OutcomeStatus, actor: string, nowMs: number, note: string | null, resultRef: string | null): Outcome => ({
  ...o,
  status,
  resolvedBy: actor,
  resolvedAt: new Date(nowMs).toISOString(),
  note,
  resultRef,
})

/**
 * The only way minutes reach the log. Runs the normal RAID rule for that outcome, dedupes
 * against what's already logged, and tags the audit event with the meeting.
 */
export function confirmOutcome(
  meeting: RaidMeeting,
  outcomeId: string,
  items: RaidItem[],
  actor: string,
  nowMs: number,
  opts: { createAnyway?: boolean } = {},
): Result<Confirmation> {
  const o = meeting.outcomes.find((x) => x.id === outcomeId)
  if (!o) return { ok: false, error: "That outcome isn't on this meeting." }
  if (o.status !== "proposed") return { ok: false, error: `Already ${o.status}.` }
  if (!meeting.heldAt) return { ok: false, error: "The meeting hasn't been recorded as held." }
  if (blank(actor)) return { ok: false, error: "A named actor is required." }
  const tag = `[RAID meeting w/c ${meeting.weekOf}]`
  const at = new Date(nowMs).toISOString()
  const dup = (note: string): Result<Confirmation> => ({ ok: true, value: { outcome: resolved(o, "duplicate", actor, nowMs, note, null), before: null, after: null, draft: null } })

  if (o.kind === "new-item") {
    const draft = draftFromOutcome(o, meeting)
    if (!draft.type) return { ok: false, error: "New items need a type: R, A, I or D." }
    const errors = validateDraft(draft)
    if (errors.length) return { ok: false, error: errors[0].message, errors: errors.map((e) => e.message) }
    const matches = findDuplicates(draft as RaidDraft, items)
    if (matches.some((m) => m.strength === "block")) return dup(`Already logged as ${matches.find((m) => m.strength === "block")!.ref}.`)
    const d = dedupeDecision(matches, !!opts.createAnyway)
    if (!d.ok) return { ok: false, error: d.error }
    return { ok: true, value: { outcome: resolved(o, "confirmed", actor, nowMs, null, null), before: null, after: null, draft: draft as RaidDraft } }
  }

  const item = items.find((i) => i.ref === o.ref)
  if (!o.ref || !item) return { ok: false, error: `No RAID item ${o.ref ?? "(missing reference)"} to link this to.` }
  if (item.state === "merged") return { ok: false, error: `${item.ref} was merged; link the surviving item instead.` }
  const f = o.fields
  let res: Result<RaidItem>

  if (o.kind === "decision") {
    if (item.decisions.some((d) => normaliseTitle(d.decision) === normaliseTitle(f.decision))) return dup(`${item.ref} already has this decision.`)
    const options = f.options ? f.options.split(";").map((x) => x.trim()).filter(Boolean) : [f.decision]
    res = recordDecision(item, { options, decision: f.decision, decisionMaker: f.decisionMaker, date: f.date, rationale: f.rationale, resultingActions: [] }, actor, nowMs)
  } else if (o.kind === "action") {
    if (!isLive(item)) return { ok: false, error: `${item.ref} is closed.` }
    if (blank(f.text)) return { ok: false, error: "The action needs text." }
    if (blank(f.owner)) return { ok: false, error: "The action needs an owner." }
    if (!isDate(f.due)) return { ok: false, error: "The action needs a due date (YYYY-MM-DD)." }
    if (item.actions.some((a) => !a.done && normaliseTitle(a.text) === normaliseTitle(f.text))) return dup(`${item.ref} already has this open action.`)
    const id = `m${meeting.id}-${o.line}`
    res = {
      ok: true,
      value: {
        ...item,
        actions: [...item.actions, { id, text: f.text, owner: f.owner, due: f.due, done: false }],
        history: [...item.history, { at, actor, kind: "action", reason: `${f.owner} to ${f.text} by ${f.due}` }],
      },
    }
  } else if (o.kind === "retest") {
    if (item.retests.some((r) => normaliseTitle(r.evidence) === normaliseTitle(`${tag} ${f.evidence}`))) return dup(`${item.ref} already has this retest.`)
    res = recordRetest(item, { actor, result: f.result as RaidRetest["result"], evidence: f.evidence ? `${tag} ${f.evidence}` : "" }, nowMs)
  } else {
    if (item.state === "closed") return dup(`${item.ref} is already closed.`)
    res = closeItem(item, { actor, evidence: f.evidence ? `${tag} ${f.evidence}` : "", residual: f.residual, retestOutcome: (f.retestOutcome || null) as RaidRetest["result"] | null }, nowMs)
  }
  if (!res.ok) return res
  const after = res.value
  const last = after.history[after.history.length - 1]
  const history = [...after.history.slice(0, -1), { ...last, reason: `${tag} ${last.reason}` }]
  const resultRef = o.kind === "action" ? `${item.ref}#m${meeting.id}-${o.line}` : item.ref
  return { ok: true, value: { outcome: resolved(o, "confirmed", actor, nowMs, null, resultRef), before: item, after: { ...after, history }, draft: null } }
}

export function rejectOutcome(meeting: RaidMeeting, outcomeId: string, actor: string, reason: string, nowMs: number): Result<Outcome> {
  const o = meeting.outcomes.find((x) => x.id === outcomeId)
  if (!o) return { ok: false, error: "That outcome isn't on this meeting." }
  if (o.status !== "proposed") return { ok: false, error: `Already ${o.status}.` }
  if (blank(reason)) return { ok: false, error: "Say why it's being rejected." }
  return { ok: true, value: resolved(o, "rejected", actor, nowMs, reason.trim(), null) }
}

// --- cadence proof ------------------------------------------------------------------

export type WeekStatus = "held" | "late" | "missed" | "not-held-yet" | "upcoming"
export type CadenceExceptionKind = "missed" | "not-held-yet" | "late" | "no-agenda" | "no-minutes" | "outcomes-unconfirmed"
export type CadenceException = { weekOf: string; kind: CadenceExceptionKind; detail: string; routeTo: string[] }

export const EXCEPTION_LABEL: Record<CadenceExceptionKind, string> = {
  missed: "Meeting missed",
  "not-held-yet": "Meeting not held yet",
  late: "Held late",
  "no-agenda": "No agenda generated",
  "no-minutes": "No minutes captured",
  "outcomes-unconfirmed": "Outcomes not confirmed",
}

export type CadenceWeek = {
  weekOf: string
  meetingDate: string
  meetingId: number | null
  status: WeekStatus
  heldOn: string | null
  agenda: boolean
  minutes: boolean
  decisions: number
  actions: number
  pendingOutcomes: number
  overdueDelta: number | null
  escalationDelta: number | null
  exceptions: CadenceException[]
}

const ROUTE = [COO.email, CEO.email]

/** One row per week from `fromWeek` to this week, newest first, with every exception. */
export function cadenceProof(meetings: RaidMeeting[], fromWeek: string, nowMs: number): CadenceWeek[] {
  const today = isoDay(nowMs)
  const current = weekOf(nowMs)
  const weeks: CadenceWeek[] = []
  let prevAgenda: Agenda | null = null
  for (let w = weekOf(dayStart(fromWeek)); w <= current; w = addDays(w, 7)) {
    const m = meetings.find((x) => x.weekOf === w) ?? null
    const meetingDate = meetingDateFor(w)
    const heldOn = m?.heldAt ? m.heldAt.slice(0, 10) : null
    const weekOver = today >= addDays(w, 7)
    let status: WeekStatus
    if (heldOn) status = heldOn <= meetingDate ? "held" : "late"
    else if (weekOver) status = "missed"
    else if (today > meetingDate) status = "not-held-yet"
    else status = "upcoming"
    const ex: CadenceException[] = []
    const push = (kind: CadenceExceptionKind, detail: string) => ex.push({ weekOf: w, kind, detail, routeTo: ROUTE })
    if (status === "missed") push("missed", `No RAID meeting was held for the week of ${w}.`)
    if (status === "not-held-yet") push("not-held-yet", `The meeting was due ${meetingDate} and hasn't been recorded.`)
    if (status === "late") push("late", `Held ${heldOn}, after the ${meetingDate} slot.`)
    if (heldOn && !m?.agenda) push("no-agenda", "Held without a generated agenda.")
    if (heldOn && !m!.minutes.length && today >= addDays(heldOn, MINUTES_GRACE_DAYS)) push("no-minutes", `No minutes captured ${MINUTES_GRACE_DAYS} days after the meeting.`)
    const pending = m ? m.outcomes.filter((o) => o.status === "proposed").length : 0
    if (heldOn && pending && today >= addDays(heldOn, MINUTES_GRACE_DAYS)) push("outcomes-unconfirmed", `${plural(pending, "outcome")} from the minutes still to confirm or reject.`)
    const confirmed = m ? m.outcomes.filter((o) => o.status === "confirmed") : []
    const agenda = m?.agenda ?? null
    weeks.push({
      weekOf: w,
      meetingDate,
      meetingId: m?.id ?? null,
      status,
      heldOn,
      agenda: !!agenda,
      minutes: !!m?.minutes.length,
      decisions: confirmed.filter((o) => o.kind === "decision").length,
      actions: confirmed.filter((o) => o.kind === "action").length,
      pendingOutcomes: pending,
      overdueDelta: agenda && prevAgenda ? agenda.counts.overdue - prevAgenda.counts.overdue : null,
      escalationDelta: agenda && prevAgenda ? agenda.counts.escalations - prevAgenda.counts.escalations : null,
      exceptions: ex,
    })
    if (agenda && heldOn) prevAgenda = agenda
  }
  return weeks.reverse()
}

// --- derived meeting KPIs -------------------------------------------------------------

export type MeetingKpis = {
  weeksDue: number
  heldOnCadence: number
  heldLate: number
  missed: number
  minutesCaptured: number
  agendaItems: number
  agendaItemsCleared: number
  clearedFromWeek: string | null
  decisionsMade: number
  actionsCreated: number
  actionsCompleted: number
  actionsOverdue: number
  openExceptions: number
  asOf: string
  source: string
}

const TRACKED: AgendaKey[] = ["overdue", "escalations", "decisions", "due-soon", "duplicates"]

/** Always computed from meetings, the cadence rows and the log; nothing can be typed in. */
export function meetingKpis(meetings: RaidMeeting[], weeks: CadenceWeek[], items: RaidItem[], current: Agenda, nowMs: number, source: string): MeetingKpis {
  const today = isoDay(nowMs)
  const due = weeks.filter((w) => w.status !== "upcoming")
  const lastHeld = [...meetings].filter((m) => m.heldAt && m.agenda).sort((a, b) => (a.weekOf < b.weekOf ? 1 : -1))[0]
  const nowKeys = new Set(current.sections.filter((s) => TRACKED.includes(s.key)).flatMap((s) => s.entries.map((e) => e.key)))
  const tracked = lastHeld ? lastHeld.agenda!.sections.filter((s) => TRACKED.includes(s.key)).flatMap((s) => s.entries) : []
  const confirmed = meetings.flatMap((m) => m.outcomes.filter((o) => o.status === "confirmed"))
  const actions = confirmed.filter((o) => o.kind === "action")
  const actionState = (o: Outcome) => {
    const [ref, id] = (o.resultRef ?? "").split("#")
    const a = items.find((i) => i.ref === ref)?.actions.find((x) => x.id === id)
    return { done: !!a?.done, due: a?.due ?? o.fields.due }
  }
  return {
    weeksDue: due.length,
    heldOnCadence: due.filter((w) => w.status === "held").length,
    heldLate: due.filter((w) => w.status === "late").length,
    missed: due.filter((w) => w.status === "missed").length,
    minutesCaptured: due.filter((w) => w.minutes).length,
    agendaItems: tracked.length,
    agendaItemsCleared: tracked.filter((e) => !nowKeys.has(e.key)).length,
    clearedFromWeek: lastHeld?.weekOf ?? null,
    decisionsMade: confirmed.filter((o) => o.kind === "decision").length,
    actionsCreated: actions.length,
    actionsCompleted: actions.filter((o) => actionState(o).done).length,
    actionsOverdue: actions.filter((o) => {
      const s = actionState(o)
      return !s.done && s.due < today
    }).length,
    openExceptions: weeks.reduce((n, w) => n + w.exceptions.length, 0),
    asOf: new Date(nowMs).toISOString(),
    source,
  }
}

// --- access ----------------------------------------------------------------------------

const emailOf = (u: { email?: string | null }) => (u.email ?? "").trim().toLowerCase()
const ownsArea = (u: RuleUser, area: FeedArea) => emailOf(u) === AREA_OWNERS[area].email || (area === "people" && !!u.isHrLead)

/** Cosmin (chair) and Martin see and run everything. */
export const hasFullMeetingAccess = (u: RuleUser) => !!u.isCompany && (!!u.isOwner || emailOf(u) === COO.email || emailOf(u) === CEO.email)
export const canChair = hasFullMeetingAccess
export const canSeeMeetings = (u: RuleUser) => hasFullMeetingAccess(u) || canSeeRaid(u)
export const isAttendee = (u: RuleUser, m: RaidMeeting) => !!emailOf(u) && m.attendees.some((p) => p.email.toLowerCase() === emailOf(u))

function entryVisible(u: RuleUser, e: AgendaEntry, items: RaidItem[]) {
  if (e.itemId != null) {
    const item = items.find((i) => i.id === e.itemId)
    return !!item && canSeeItem(u, item)
  }
  if (e.ownerEmail && e.ownerEmail === emailOf(u)) return true
  return !!e.area && !!u.isCompany && ownsArea(u, e.area)
}

/** Everyone else sees only the agenda lines for their area or their items. */
export function visibleAgenda(u: RuleUser, a: Agenda, items: RaidItem[]): Agenda {
  if (hasFullMeetingAccess(u)) return a
  return { ...a, filtered: true, sections: a.sections.map((s) => ({ ...s, entries: s.entries.filter((e) => entryVisible(u, e, items)) })) }
}

/** The full minutes text: chair, CEO and the people who were in the room. */
export const canSeeMinutes = (u: RuleUser, m: RaidMeeting) => hasFullMeetingAccess(u) || isAttendee(u, m)

export function visibleOutcomes(u: RuleUser, m: RaidMeeting, items: RaidItem[]): Outcome[] {
  if (hasFullMeetingAccess(u)) return m.outcomes
  return m.outcomes.filter((o) => {
    if (o.kind === "new-item") {
      const area = FEED_AREAS.find((a) => a === o.fields.area?.toLowerCase())
      return !!area && !!u.isCompany && ownsArea(u, area)
    }
    const item = items.find((i) => i.ref === o.ref)
    return !!item && canSeeItem(u, item)
  })
}

export const visibleExceptions = (u: RuleUser, weeks: CadenceWeek[]) => (hasFullMeetingAccess(u) ? weeks.flatMap((w) => w.exceptions) : [])
