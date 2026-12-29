import { recognisedHolidayOn } from "@/lib/confirmation-rules-shared"

// Closure-aware weekly confirmation deadlines.
//
// The weekly confirmation deadline is Saturday 18:00 London (the week-ending
// date). If a site is closed on its deadline day, the deadline moves to 18:00
// on the next day the site is open and the week is flagged a "closure week"
// for that site, so a closure never reads as a missed confirmation.
//
// Closed days come from data the app already holds:
//  - recognised holidays (25 Dec, 1 Jan — lib/confirmation-rules-shared.ts),
//    which apply to every site;
//  - declared site closures below.

export type SiteClosure = {
  /** "all" or the specific site ids that were closed. */
  siteIds: "all" | number[]
  from: string
  to: string
  reason: string
  source: string
}

export const SITE_CLOSURES: SiteClosure[] = [
  {
    siteIds: "all",
    from: "2026-12-24",
    to: "2026-12-28",
    reason: "Christmas closure",
    source: "Martin brief 29 Dec 2026 (shops closed 24-28 Dec)",
  },
]

export const CONFIRMATION_DEADLINE_HOUR = 18
const MAX_DEADLINE_SHIFT_DAYS = 31

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

export function siteClosureOn(
  siteId: number,
  iso: string,
  closures: SiteClosure[] = SITE_CLOSURES,
): string | null {
  const recognised = recognisedHolidayOn(iso)
  if (recognised) return recognised
  const hit = closures.find(
    (c) => (c.siteIds === "all" || c.siteIds.includes(siteId)) && iso >= c.from && iso <= c.to,
  )
  return hit ? hit.reason : null
}

export type ConfirmationDeadline = {
  siteId: number
  weekEnding: string
  /** The normal deadline date (the week-ending Saturday). */
  scheduledDate: string
  /** The effective deadline date after skipping closed days. */
  deadlineDate: string
  hour: number
  /** True when the deadline was moved because the site was closed. */
  closureWeek: boolean
  closureReason: string | null
}

export function confirmationDeadlineFor(
  siteId: number,
  weekEnding: string,
  closures: SiteClosure[] = SITE_CLOSURES,
): ConfirmationDeadline {
  let date = weekEnding
  let reason: string | null = null
  for (let i = 0; i < MAX_DEADLINE_SHIFT_DAYS; i++) {
    const closed = siteClosureOn(siteId, date, closures)
    if (!closed) break
    reason ??= closed
    date = addDays(date, 1)
  }
  return {
    siteId,
    weekEnding,
    scheduledDate: weekEnding,
    deadlineDate: date,
    hour: CONFIRMATION_DEADLINE_HOUR,
    closureWeek: date !== weekEnding,
    closureReason: reason,
  }
}

/** London wall-clock as "YYYY-MM-DDTHH:MM" so it compares lexically. */
export function londonWallClock(now: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

export function isPastConfirmationDeadline(
  deadline: ConfirmationDeadline,
  at: Date = new Date(),
): boolean {
  const hh = String(deadline.hour).padStart(2, "0")
  return londonWallClock(at) >= `${deadline.deadlineDate}T${hh}:00`
}

export function fmtDeadline(d: ConfirmationDeadline): string {
  const [y, m, day] = d.deadlineDate.split("-").map(Number)
  const label = new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
  return `${label} ${d.hour}:00`
}
