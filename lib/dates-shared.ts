// Single source for UK calendar dates and Sunday–Saturday reporting weeks.
// Pure and client-safe. All arithmetic is on calendar dates (yyyy-mm-dd) at
// UTC noon, so neither the server's nor the browser's time zone and no BST/GMT
// change can shift a day. "Today" is always the Europe/London calendar date.

export const LONDON_TZ = "Europe/London"

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const londonDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: LONDON_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** Display a calendar date (yyyy-mm-dd) in UK format with the year, e.g. "21 Dec 2026". */
export function ukDate(iso: string | null | undefined): string {
  if (!iso) return "—"
  const d = String(iso).slice(0, 10)
  if (!ISO_DATE.test(d)) return String(iso)
  return `${Number(d.slice(8, 10))} ${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`
}

/** Today's date (yyyy-mm-dd) on the UK wall clock. */
export function londonToday(now: Date = new Date()): string {
  return londonDateFormat.format(now)
}

function toUtcNoon(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`)
}

export function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value) && !Number.isNaN(toUtcNoon(value).getTime())
}

export function addDaysIso(iso: string, days: number): string {
  const d = toUtcNoon(iso)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(iso: string): number {
  return toUtcNoon(iso).getUTCDay()
}

/** The Saturday ending the Sunday–Saturday week containing `iso` (itself if Saturday). */
export function weekEndingFor(iso: string): string {
  return addDaysIso(iso, 6 - dayOfWeek(iso))
}

/** The most recent Saturday on or before `iso` (itself if Saturday). */
export function lastWeekEndingOn(iso: string): string {
  return addDaysIso(iso, -((dayOfWeek(iso) + 1) % 7))
}

export function previousWeekEnding(weekEnding: string): string {
  return addDaysIso(weekEnding, -7)
}

export function nextWeekEnding(weekEnding: string): string {
  return addDaysIso(weekEnding, 7)
}

/** The seven dates (Sunday first) of the week ending on `weekEnding`. */
export function weekDates(weekEnding: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDaysIso(weekEnding, i - 6))
}

/** The reporting week in progress in the UK: the upcoming Saturday (today if Saturday). */
export function currentWeekEnding(now: Date = new Date()): string {
  return weekEndingFor(londonToday(now))
}

/**
 * The Saturday that most recently passed in the UK (today if Saturday).
 *
 * This is the week the Saturday-evening → Monday reporting cadence keeps
 * working on. `currentWeekEnding()` is wrong for that window: at midnight
 * Sat→Sun it jumps to the next, not-yet-traded week.
 */
export function mostRecentWeekEnding(now: Date = new Date()): string {
  return lastWeekEndingOn(londonToday(now))
}

export { londonToday as todayIso }
