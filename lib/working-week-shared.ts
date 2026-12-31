// "Working week complete" test for weekly confirmations (client-safe, pure).
//
// LTZ rule: weekly confirmations are due at the end of the WORKING week, not
// when the calendar week (Sun–Sat) has finished. A week can be confirmed as
// soon as every day has an outcome recorded and no future rota'd working time
// in that week is left unaccounted. A future day already marked day off,
// holiday, closure (or any other non-working outcome) counts as accounted.
//
// This replaces every "week has finished / week-ending date has passed" gate
// on weekly confirmations. It does not compute deadlines or overdue states.
import { fmtShortDay } from "@/lib/rota-shared"

/** Outcomes a day can carry on the weekly hours sheet. */
export const DAY_OUTCOMES = ["worked", "off", "holiday", "sickness", "absent", "not-employed"] as const

export type WorkingWeekDay = {
  date: string
  /** Recorded outcome for the day; anything not in DAY_OUTCOMES counts as none. */
  kind: string | null | undefined
  /** What the rota had for the day, when known. */
  rotaShift?: { start: string; end: string } | null
}

export type UnaccountedDay = { date: string; reason: "no-outcome" | "future-rota-hours" }

export type WorkingWeekStatus = {
  complete: boolean
  unaccounted: UnaccountedDay[]
  /** Names the specific unaccounted day(s); null when complete. */
  message: string | null
}

const isOutcome = (k: unknown): boolean => typeof k === "string" && (DAY_OUTCOMES as readonly string[]).includes(k)

/** "Sat 2 Jan" — the week-ending date beside the message already gives the year. */
const dayLabel = (iso: string) => fmtShortDay(iso).replace(",", "").replace(/ \d{4}$/, "")

function joinDays(dates: string[]): string {
  const names = dates.map(dayLabel)
  if (names.length <= 1) return names.join("")
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
}

/**
 * Is the working week complete as of `today` (Europe/London ISO date)?
 * - A day with no recorded outcome is unaccounted.
 * - A day after today still marked as worked is rota'd working time that
 *   hasn't happened yet, so it is unaccounted. Today itself counts: the last
 *   working day can be confirmed once it closes.
 */
export function workingWeekStatus(days: readonly WorkingWeekDay[], today: string): WorkingWeekStatus {
  const unaccounted: UnaccountedDay[] = []
  for (const d of days) {
    if (!isOutcome(d.kind)) unaccounted.push({ date: d.date, reason: "no-outcome" })
    else if (d.kind === "worked" && d.date > today) unaccounted.push({ date: d.date, reason: "future-rota-hours" })
  }
  if (days.length !== 7 && unaccounted.length === 0) {
    return { complete: false, unaccounted, message: "The hours sheet for this week is incomplete — every day needs an outcome." }
  }
  if (!unaccounted.length) return { complete: true, unaccounted, message: null }

  const future = unaccounted.filter((u) => u.reason === "future-rota-hours").map((u) => u.date)
  const none = unaccounted.filter((u) => u.reason === "no-outcome").map((u) => u.date)
  const parts: string[] = []
  if (future.length)
    parts.push(`${joinDays(future)} still ${future.length === 1 ? "has" : "have"} rota'd hours with no outcome recorded`)
  if (none.length) parts.push(`${joinDays(none)} ${none.length === 1 ? "has" : "have"} no outcome recorded`)
  return {
    complete: false,
    unaccounted,
    message: `${parts.join("; ")}. Mark ${unaccounted.length === 1 ? "it" : "them"} as worked, day off, holiday or sickness once known.`,
  }
}

/**
 * Pay-week gate: uses the recorded hours sheet when there is one. A week with
 * no hours sheet has no recorded outcomes, so it is only treated as accounted
 * once every day of it is in the past (nothing rota'd can still happen).
 */
export function payWeekWorkingStatus(
  weekEnding: string,
  hoursDays: readonly WorkingWeekDay[] | null,
  today: string,
): WorkingWeekStatus {
  if (hoursDays && hoursDays.length) return workingWeekStatus(hoursDays, today)
  if (weekEnding < today) return { complete: true, unaccounted: [], message: null }
  return {
    complete: false,
    unaccounted: [],
    message: "No hours have been recorded for this week yet, so the working week can't be shown as complete.",
  }
}
