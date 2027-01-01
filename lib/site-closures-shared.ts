import { recognisedHolidayOn } from "@/lib/confirmation-rules-shared"
import { CONFIRM_GRACE_HOURS, addHoursToTime, siteHoursFor, weekdayOf } from "@/lib/site-hours-shared"

// Closure-aware weekly confirmation deadlines.
//
// The weekly confirmation deadline is two hours after closing on the site's
// last working day of the week (Saturday, or earlier if the site is closed on
// Saturdays), from lib/site-hours-shared.ts. If a site is closed on its
// deadline day by a one-off closure, the deadline moves to closing + 2h on its
// next open day and the week is flagged a "closure week" for that site, so a
// closure never reads as a missed confirmation.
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

/** PLACEHOLDER for sites without held opening hours (Cavendish, pending its
 *  Fresha hours): the old flat Saturday 18:00 deadline. */
export const PLACEHOLDER_DEADLINE_TIME = "18:00"
/** @deprecated kept for callers that only need the placeholder hour. */
export const CONFIRMATION_DEADLINE_HOUR = 18
const MAX_DEADLINE_SHIFT_DAYS = 31

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

/** Whether the site's regular weekly hours have it open on this date. Sites
 *  without held hours (placeholder) are treated as open every day. */
function openByHours(siteId: number, iso: string): boolean {
  const hours = siteHoursFor(siteId)
  return hours ? hours.days[weekdayOf(iso)] !== null : true
}

/** Deadline time on a given open day: closing time + the grace hours, or the
 *  placeholder 18:00 for sites without held hours. */
function deadlineTimeOn(siteId: number, iso: string): string {
  const day = siteHoursFor(siteId)?.days[weekdayOf(iso)]
  return day ? addHoursToTime(day.close, CONFIRM_GRACE_HOURS) : PLACEHOLDER_DEADLINE_TIME
}

/** The site's last working day of the week ending `weekEnding` (Saturday),
 *  from its regular hours only. Falls back to the Saturday if the site has no
 *  open day at all that week. */
export function lastWorkingDayOfWeek(siteId: number, weekEnding: string): string {
  for (let back = 0; back < 7; back++) {
    const iso = addDays(weekEnding, -back)
    if (openByHours(siteId, iso)) return iso
  }
  return weekEnding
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
  /** The normal deadline date: the week-ending Saturday, or the site's last
   *  working day that week when it is closed on Saturdays. */
  scheduledDate: string
  /** The effective deadline date after skipping one-off closures. */
  deadlineDate: string
  /** London wall-clock "HH:MM": closing time + 2 hours on the deadline day. */
  time: string
  /** Whole hour of `time` (kept for older callers). */
  hour: number
  /** "hours" = from the site's held opening hours; "placeholder" = flat
   *  Saturday 18:00 until the site's real hours are supplied (Cavendish). */
  basis: "hours" | "placeholder"
  /** True when the deadline was moved because the site was closed. */
  closureWeek: boolean
  closureReason: string | null
}

// Settled rule (Martin, 1 Jan 2027): a site's weekly confirmation is due
// within two hours of closing on the Saturday the week ends, or on its last
// working day that week if it is closed on Saturdays. Past that, the week is
// overdue. A one-off closure (Christmas, bank holidays) on the deadline day
// moves it to the site's next open day, so a closure never reads as missed.
export function confirmationDeadlineFor(
  siteId: number,
  weekEnding: string,
  closures: SiteClosure[] = SITE_CLOSURES,
): ConfirmationDeadline {
  const scheduled = lastWorkingDayOfWeek(siteId, weekEnding)
  let date = scheduled
  let reason: string | null = null
  for (let i = 0; i < MAX_DEADLINE_SHIFT_DAYS; i++) {
    const closed = siteClosureOn(siteId, date, closures)
    if (closed) {
      reason ??= closed
    } else if (openByHours(siteId, date)) {
      break
    }
    date = addDays(date, 1)
  }
  const time = deadlineTimeOn(siteId, date)
  return {
    siteId,
    weekEnding,
    scheduledDate: scheduled,
    deadlineDate: date,
    time,
    hour: Number(time.slice(0, 2)),
    basis: siteHoursFor(siteId) ? "hours" : "placeholder",
    closureWeek: date !== scheduled,
    closureReason: reason,
  }
}

/** Whether a site's confirmation deadline for a week has passed at `at`. */
export function isPastSiteDeadline(siteId: number, weekEnding: string, at: Date = new Date()): boolean {
  return isPastConfirmationDeadline(confirmationDeadlineFor(siteId, weekEnding), at)
}

/** Whether every listed site's deadline for the week has passed — the point
 *  at which the week as a whole is complete. */
export function isPastAllSiteDeadlines(
  siteIds: readonly number[],
  weekEnding: string,
  at: Date = new Date(),
): boolean {
  return siteIds.every((id) => isPastSiteDeadline(id, weekEnding, at))
}

/** Short wording of a site's regular deadline, e.g. "Sat 19:00" / "Fri 22:00". */
export function regularDeadlineLabel(siteId: number): string {
  const sat = "2027-01-02"
  const day = lastWorkingDayOfWeek(siteId, sat)
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
  return `${names[weekdayOf(day)]} ${deadlineTimeOn(siteId, day)}`
}

/** One-line wording of every site's regular deadline for user-facing copy,
 *  e.g. "Soresby Sat 19:00 · Woodseats Sat 19:00 · Academy Fri 22:00 ·
 *  Cavendish Sat 18:00". */
export function deadlineRuleSummary(): string {
  const seeded = Object.values(SITE_HOURS_FOR_SUMMARY()).map(
    (s) => `${s.short} ${regularDeadlineLabel(s.siteId)}`,
  )
  return [...seeded, `Cavendish ${regularDeadlineLabel(2)}`].join(" · ")
}

function SITE_HOURS_FOR_SUMMARY(): { siteId: number; short: string }[] {
  return [
    { siteId: 1, short: "Soresby" },
    { siteId: 3, short: "Woodseats" },
    { siteId: 4, short: "Academy" },
  ].filter((s) => siteHoursFor(s.siteId) !== null)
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
  return londonWallClock(at) >= `${deadline.deadlineDate}T${deadline.time}`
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
  return `${label} ${d.time}`
}
