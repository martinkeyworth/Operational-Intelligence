// Client-safe helpers and types. No server-only / database imports here.

export type Rag = "green" | "amber" | "red"

const RAG_ORDER: Record<Rag, number> = { red: 0, amber: 1, green: 2 }

/** Worst (most severe) RAG wins when rolling up. */
export function rollUpRag(values: Rag[]): Rag {
  if (values.length === 0) return "green"
  return values.reduce((worst, v) => (RAG_ORDER[v] < RAG_ORDER[worst] ? v : worst))
}

/** RAG from attainment percentage against target.
 *  Green only when target is achieved or surpassed (>= 100%).
 *  Amber when within 10% under target (90% - 99%).
 *  Red when more than 10% under target (< 90%). */
export function ragFromAttainment(pct: number): Rag {
  if (pct >= 100) return "green"
  if (pct >= 90) return "amber"
  return "red"
}

/**
 * A holiday booking is editable (change or cancel) only UP TO the day it
 * starts. Once the start date has arrived (today or earlier), the booking is
 * FIXED and can no longer be changed or cancelled — by the individual OR their
 * manager. Cover is arranged by then, so the dates lock. Used both server-side
 * (as the real guard in the team actions) and client-side (to hide the
 * Change/Cancel controls) so the two always agree.
 */
export function isHolidayLocked(startISO: string): boolean {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const start = new Date(startISO + "T00:00:00")
  if (Number.isNaN(start.getTime())) return false
  return start.getTime() <= today.getTime()
}

export function fmtGBP(n: number, opts: { decimals?: boolean } = {}): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: opts.decimals ? 2 : 0,
    maximumFractionDigits: opts.decimals ? 2 : 0,
  }).format(n)
}

/** Format an ISO date (yyyy-mm-dd) as e.g. "24 Jan 2026". */
export function fmtWeek(iso: string): string {
  const d = new Date(iso + "T00:00:00")
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
}

export function fmtWeekLong(iso: string): string {
  const d = new Date(iso + "T00:00:00")
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

/** Format an ISO date (yyyy-mm-dd, optionally with time) as e.g. "24 Jan 2026". */
export function fmtDate(iso: string): string {
  const d = new Date(iso.length === 10 ? iso + "T00:00:00" : iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

// ---------------------------------------------------------------------------
// Reporting week + submission deadline
// ---------------------------------------------------------------------------
// Submissions run Saturday-to-Saturday and are due by 18:00 (Europe/London) on
// the week-ending Saturday. The "current" reporting week is therefore the
// UPCOMING Saturday — e.g. on Wed 10 Jun the live week ends Sat 13 Jun. A
// submission only becomes "outstanding" once that Saturday 6pm deadline has
// passed; before then a missing entry is simply still awaited, not overdue.

const SUBMISSION_DEADLINE_HOUR = 18 // 6pm

export { todayIso, currentWeekEnding, mostRecentWeekEnding, weekEndingFor, weekDates } from "@/lib/dates-shared"

/** Now, expressed as a Date carrying Europe/London wall-clock components. */
function londonNow(now: Date): Date {
  return new Date(now.toLocaleString("en-US", { timeZone: "Europe/London" }))
}

/** Whether the 18:00 Saturday submission deadline for a week has passed. */
export function isPastSubmissionDeadline(
  weekEnding: string,
  now: Date = new Date(),
): boolean {
  const [y, m, d] = weekEnding.split("-").map(Number)
  // Deadline and "now" are both built as Dates representing London wall-clock,
  // so a direct time comparison is valid.
  const deadline = new Date(y, m - 1, d, SUBMISSION_DEADLINE_HOUR, 0, 0, 0)
  return londonNow(now).getTime() >= deadline.getTime()
}
