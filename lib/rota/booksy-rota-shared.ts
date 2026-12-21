// Booksy -> team rota derivation and site utilisation. Pure (no DB, no IO, no
// Booksy calls). PREVIEW ONLY: Booksy has no public or partner API (see the
// "booksy" entry in lib/feeds/registry-shared.ts), so preview runs on the MOCK
// snapshot in booksy-mock-shared.ts. Nothing here reads or writes Booksy.
//
// Conflict rule:
//   - Barbers: Booksy wins. A manual entry for a barber is ignored and reported.
//   - Apprentices: manual wins (they are not on Booksy the same way). A Booksy
//     row for an apprentice is ignored and reported.
//   - A manager can flag an exception on a rota day. It is recorded with
//     reason, date and who flagged it, and shown next to the day. It never
//     changes the Booksy hours.

import { addDaysIso, dayOfWeek } from "@/lib/dates-shared"
import { AREA_OWNER, type Person } from "@/lib/recruitment/loopback-shared"
import { APPROVER, TERMINAL_STAGES, type PipelineStage, PIPELINE_STAGES } from "@/lib/recruitment/pipeline-shared"
import type { LoopbackCandidate } from "@/lib/recruitment/loopback-shared"

export const BOOKSY_SITES = [
  { siteId: 1, siteName: "Soresby / Chesterfield" },
  { siteId: 3, siteName: "Woodseats" },
] as const

export const BOOKSY_REFRESH = {
  scheduled: "Every Monday 08:00 Europe/London, before the weekly report and the 09:30 crawls",
  onDemand: "Site manager or HR presses Refresh from Booksy for one site and week",
  status: "Proposed — Martin to confirm",
} as const

export const BOOKSY_ACCESS_NOTE =
  "Booksy has no public or partner API for availability. A live sync needs Booksy partner access or a weekly availability export from Booksy Biz. No Booksy credentials are used and Booksy is never scraped."

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const

export type StaffMember = { ref: string; name: string; siteId: number; apprentice: boolean }

/** One available block for one staff member on one day, as read from Booksy. */
export type BooksyAvailability = {
  siteId: number
  siteName: string
  /** Booksy profile for the site; null when not recorded (never guessed). */
  booksyProfile: string | null
  staffRef: string
  staffName: string
  date: string
  dayOfWeek: (typeof DAY_NAMES)[number]
  availableStart: string
  availableEnd: string
  availableHours: number
  lastSyncedAt: string
  sourceSnapshotId: string
  mock: boolean
}

export type ManualRotaEntry = {
  id: string
  staffRef: string
  date: string
  start: string
  end: string
  enteredBy: string
}

export type RotaException = {
  id: string
  staffRef: string
  date: string
  reason: string
  flaggedOn: string
  flaggedBy: string
}

export type RotaDay = {
  staffRef: string
  staffName: string
  siteId: number
  date: string
  start: string
  end: string
  hours: number
  source: "booksy" | "manual"
  sourceRef: string
  exceptions: RotaException[]
}

export type RotaConflict = { kind: "manual-ignored" | "booksy-ignored" | "invalid-times" | "hours-mismatch" | "unknown-staff"; ref: string; detail: string }

/** Hours between HH:MM times; null when either time is invalid or end is not after start. */
export function hoursBetween(start: string, end: string): number | null {
  const m = (t: string) => {
    const r = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t)
    return r ? Number(r[1]) * 60 + Number(r[2]) : null
  }
  const s = m(start)
  const e = m(end)
  if (s === null || e === null || e <= s) return null
  return (e - s) / 60
}

export function validateException(x: Partial<RotaException>): string[] {
  const errors: string[] = []
  if (!x.reason?.trim()) errors.push("reason is required")
  if (!x.flaggedBy?.trim()) errors.push("who flagged it is required")
  if (!x.flaggedOn || !/^\d{4}-\d{2}-\d{2}$/.test(x.flaggedOn)) errors.push("flagged date is required")
  if (!x.date || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) errors.push("rota date is required")
  return errors
}

export function deriveRota(input: {
  staff: StaffMember[]
  booksy: BooksyAvailability[]
  manual: ManualRotaEntry[]
  exceptions: RotaException[]
}): { days: RotaDay[]; conflicts: RotaConflict[]; rejectedExceptions: { exception: RotaException; errors: string[] }[] } {
  const staff = new Map(input.staff.map((s) => [s.ref, s]))
  const days: RotaDay[] = []
  const conflicts: RotaConflict[] = []

  for (const b of input.booksy) {
    const who = staff.get(b.staffRef)
    if (!who) {
      conflicts.push({ kind: "unknown-staff", ref: b.sourceSnapshotId, detail: `${b.staffName} on ${b.date} is not in the team list` })
      continue
    }
    if (who.apprentice) {
      conflicts.push({ kind: "booksy-ignored", ref: b.sourceSnapshotId, detail: `${who.name} is an apprentice: manual rota wins over Booksy (${b.date})` })
      continue
    }
    const hours = hoursBetween(b.availableStart, b.availableEnd)
    if (hours === null) {
      conflicts.push({ kind: "invalid-times", ref: b.sourceSnapshotId, detail: `${who.name} ${b.date} ${b.availableStart}–${b.availableEnd}` })
      continue
    }
    if (Math.abs(hours - b.availableHours) > 0.001) {
      conflicts.push({ kind: "hours-mismatch", ref: b.sourceSnapshotId, detail: `${who.name} ${b.date}: Booksy says ${b.availableHours}h, times give ${hours}h (times used)` })
    }
    days.push({ staffRef: who.ref, staffName: who.name, siteId: who.siteId, date: b.date, start: b.availableStart, end: b.availableEnd, hours, source: "booksy", sourceRef: b.sourceSnapshotId, exceptions: [] })
  }

  for (const m of input.manual) {
    const who = staff.get(m.staffRef)
    if (!who) {
      conflicts.push({ kind: "unknown-staff", ref: m.id, detail: `manual entry ${m.id} has no team member` })
      continue
    }
    if (!who.apprentice) {
      conflicts.push({ kind: "manual-ignored", ref: m.id, detail: `${who.name} is a barber: Booksy wins over the manual entry (${m.date})` })
      continue
    }
    const hours = hoursBetween(m.start, m.end)
    if (hours === null) {
      conflicts.push({ kind: "invalid-times", ref: m.id, detail: `${who.name} ${m.date} ${m.start}–${m.end}` })
      continue
    }
    days.push({ staffRef: who.ref, staffName: who.name, siteId: who.siteId, date: m.date, start: m.start, end: m.end, hours, source: "manual", sourceRef: m.id, exceptions: [] })
  }

  const rejectedExceptions: { exception: RotaException; errors: string[] }[] = []
  for (const x of input.exceptions) {
    const errors = validateException(x)
    const day = days.find((d) => d.staffRef === x.staffRef && d.date === x.date)
    if (!day) errors.push("no rota day for that person and date")
    if (errors.length) rejectedExceptions.push({ exception: x, errors })
    else day!.exceptions.push(x)
  }

  days.sort((a, b) => a.siteId - b.siteId || a.date.localeCompare(b.date) || a.staffName.localeCompare(b.staffName))
  return { days, conflicts, rejectedExceptions }
}

export function dayName(iso: string): (typeof DAY_NAMES)[number] {
  return DAY_NAMES[dayOfWeek(iso)]
}

// --- Utilisation --------------------------------------------------------------

/** Thresholds are proposals for Martin to confirm. Compared exactly (no rounding). */
export const UTILISATION_THRESHOLDS = { watchPct: 75, hireCallPct: 80, status: "Proposed — Martin to confirm" } as const

export type UtilisationBand = "missing" | "below-watch" | "watch" | "hire-call"

export type SiteUtilisation = {
  siteId: number
  siteName: string
  weekCommencing: string
  /** Booksy-sourced (barber) rota hours. Apprentice manual hours are excluded because they are not bookable on Booksy. */
  availableHours: number
  bookedHours: number | null
  /** Rounded to 1 dp for display only; the band uses the exact ratio. */
  utilisationPct: number | null
  band: UtilisationBand
  rotaRefs: string[]
}

const toMinutes = (h: number) => Math.round(h * 60)

export function bandFor(bookedHours: number | null, availableHours: number): UtilisationBand {
  if (bookedHours === null || availableHours <= 0) return "missing"
  const booked = toMinutes(bookedHours) * 100
  const available = toMinutes(availableHours)
  if (booked >= UTILISATION_THRESHOLDS.hireCallPct * available) return "hire-call"
  if (booked >= UTILISATION_THRESHOLDS.watchPct * available) return "watch"
  return "below-watch"
}

export function siteUtilisation(input: {
  siteId: number
  siteName: string
  weekCommencing: string
  days: RotaDay[]
  bookedHours: number | null
}): SiteUtilisation {
  const weekEnd = addDaysIso(input.weekCommencing, 6)
  const inWeek = input.days.filter((d) => d.siteId === input.siteId && d.source === "booksy" && d.date >= input.weekCommencing && d.date <= weekEnd)
  const availableHours = inWeek.reduce((s, d) => s + d.hours, 0)
  const band = bandFor(input.bookedHours, availableHours)
  return {
    siteId: input.siteId,
    siteName: input.siteName,
    weekCommencing: input.weekCommencing,
    availableHours,
    bookedHours: input.bookedHours,
    utilisationPct: band === "missing" ? null : Math.round((input.bookedHours! / availableHours) * 1000) / 10,
    band,
    rotaRefs: inWeek.map((d) => d.sourceRef),
  }
}

// --- Call to hire -------------------------------------------------------------

export const HIRE_CALL_OWNERS: readonly Person[] = [AREA_OWNER.Capacity, AREA_OWNER.People]
export const HIRE_CALL_DUE_RULE = "Wednesday of the same week (2 days after the Monday report)"

export type PipelineLink = {
  openCandidates: number
  barberChair: number
  typeNotSet: number
  byStage: Record<PipelineStage, number>
  candidateIds: string[]
  previewSeed: boolean
}

export type HireCallAction = {
  id: string
  siteId: number
  siteName: string
  weekCommencing: string
  title: string
  owners: Person[]
  dueOn: string
  dueRule: string
  utilisationPct: number
  pipeline: PipelineLink
  completedOn: string | null
}

const CLOSED: readonly PipelineStage[] = [...TERMINAL_STAGES, "Not interested"]

/** Open barber candidates (barber-chair or type not set) a hire call can work from. */
export function pipelineLink(candidates: LoopbackCandidate[]): PipelineLink {
  const open = candidates.filter((c) => !CLOSED.includes(c.stage) && (c.candidateType === "barber-chair" || c.candidateType === null))
  const byStage = Object.fromEntries(PIPELINE_STAGES.map((s) => [s, 0])) as Record<PipelineStage, number>
  for (const c of open) byStage[c.stage] += 1
  return {
    openCandidates: open.length,
    barberChair: open.filter((c) => c.candidateType === "barber-chair").length,
    typeNotSet: open.filter((c) => c.candidateType === null).length,
    byStage,
    candidateIds: open.map((c) => c.id),
    previewSeed: open.some((c) => c.previewSeed),
  }
}

/** One hire call per site and week, only in the hire-call band. Owners are Cosmin + Luke, never Martin. */
export function hireCallFor(u: SiteUtilisation, candidates: LoopbackCandidate[]): HireCallAction | null {
  if (u.band !== "hire-call" || u.utilisationPct === null) return null
  const owners = HIRE_CALL_OWNERS.filter((p) => p.email.toLowerCase() !== APPROVER.email)
  const pipeline = pipelineLink(candidates)
  return {
    id: `HIRE-${u.siteId}-${u.weekCommencing}`,
    siteId: u.siteId,
    siteName: u.siteName,
    weekCommencing: u.weekCommencing,
    title: `Call to hire: ${u.siteName} at ${u.utilisationPct}% booked — work the ${pipeline.openCandidates} open barber candidate(s)`,
    owners: [...owners],
    dueOn: addDaysIso(u.weekCommencing, 2),
    dueRule: HIRE_CALL_DUE_RULE,
    utilisationPct: u.utilisationPct,
    pipeline,
    completedOn: null,
  }
}

export function stageSummary(p: PipelineLink): string {
  const parts = PIPELINE_STAGES.filter((s) => p.byStage[s] > 0).map((s) => `${p.byStage[s]} ${s}`)
  return parts.length ? parts.join(", ") : "none open"
}

export function isHireCallStalled(a: HireCallAction, today: string): boolean {
  return a.completedOn === null && today > a.dueOn
}
