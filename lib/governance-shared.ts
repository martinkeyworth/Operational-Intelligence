// Client-safe governance forum definitions, cadence evidence and the weekly
// site standards checklist. No traffic lights: every value is a fact or count.

export const FORUMS = [
  { key: "daily-exception", title: "Daily exception check", everyDays: 1, owner: "System · owners review" },
  { key: "weekly-leadership", title: "Weekly leadership review", everyDays: 7, owner: "COO + CEO" },
  { key: "fortnightly-raid", title: "Fortnightly RAID review", everyDays: 14, owner: "COO + CEO" },
  { key: "monthly-people", title: "Monthly people forum", everyDays: 31, owner: "HR (Luke) + owners" },
  { key: "monthly-finance", title: "Monthly finance forum", everyDays: 31, owner: "CEO + COO" },
  { key: "quarterly-board", title: "Quarterly board / strategy", everyDays: 92, owner: "CEO + leadership team" },
] as const

export type ForumKey = (typeof FORUMS)[number]["key"]
export function isForumKey(v: unknown): v is ForumKey {
  return FORUMS.some((f) => f.key === v)
}

export type MeetingRecord = {
  id: number
  forum: string
  heldOn: string
  agenda: string | null
  attendees: string | null
  minutes: string | null
  actionsOut: string | null
  completed: boolean
  recordedByName: string | null
}

/** Which pieces of evidence a held meeting is missing. */
export function missingEvidence(m: MeetingRecord): string[] {
  const gaps: string[] = []
  if (!m.attendees?.trim()) gaps.push("attendance")
  if (!m.minutes?.trim()) gaps.push("minutes")
  if (m.forum !== "daily-exception" && !m.actionsOut?.trim()) gaps.push("actions out")
  if (!m.completed) gaps.push("completion")
  return gaps
}

export type ForumEvidence = {
  key: ForumKey
  title: string
  owner: string
  everyDays: number
  lastHeld: string | null
  daysSinceLast: number | null
  /** Days past when the next one should have been held (0 = not late). */
  daysLate: number
  heldInLast90: number
  expectedInLast90: number
  withFullEvidence: number
  recent: (MeetingRecord & { gaps: string[] })[]
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000)
}

export function forumEvidence(meetings: MeetingRecord[], today: string): ForumEvidence[] {
  return FORUMS.map((f) => {
    const mine = meetings
      .filter((m) => m.forum === f.key)
      .sort((a, b) => (a.heldOn < b.heldOn ? 1 : a.heldOn > b.heldOn ? -1 : b.id - a.id))
    const last = mine[0]?.heldOn ?? null
    const since = last ? daysBetween(last, today) : null
    const in90 = mine.filter((m) => daysBetween(m.heldOn, today) <= 90)
    return {
      key: f.key,
      title: f.title,
      owner: f.owner,
      everyDays: f.everyDays,
      lastHeld: last,
      daysSinceLast: since,
      daysLate: since == null ? 0 : Math.max(0, since - f.everyDays),
      heldInLast90: in90.length,
      expectedInLast90: Math.floor(90 / f.everyDays),
      withFullEvidence: in90.filter((m) => missingEvidence(m).length === 0).length,
      recent: mine.slice(0, 6).map((m) => ({ ...m, gaps: missingEvidence(m) })),
    }
  })
}

export const STANDARDS_ITEMS = [
  { key: "cleanliness", label: "Shop floor, stations and toilets clean" },
  { key: "hygiene", label: "Tools sterilised; Barbicide / hygiene log up to date" },
  { key: "health-safety", label: "Fire exits clear, first-aid kit stocked, no H&S hazards" },
  { key: "uniform", label: "Team in uniform and presentable" },
  { key: "booking", label: "Booking system up to date; no unrecorded walk-ins" },
  { key: "cash", label: "Cash counted and matches takings recorded" },
  { key: "stock", label: "Retail stock displayed and priced" },
  { key: "signage", label: "Signage, price list and opening hours correct" },
] as const

export type StandardsKey = (typeof STANDARDS_ITEMS)[number]["key"]
export type StandardsAnswers = Record<string, { ok: boolean; note?: string }>

/** Validate a submitted checklist: every item answered; a failed item needs a note. */
export function validateStandards(items: StandardsAnswers): string | null {
  for (const it of STANDARDS_ITEMS) {
    const a = items[it.key]
    if (!a || typeof a.ok !== "boolean") return `Answer "${it.label}".`
    if (!a.ok && !a.note?.trim()) return `Add a note for the failed item "${it.label}".`
    if (a.note && a.note.length > 500) return "Notes must be 500 characters or fewer."
  }
  return null
}

export function failedCount(items: StandardsAnswers): number {
  return STANDARDS_ITEMS.filter((it) => items[it.key] && !items[it.key].ok).length
}
