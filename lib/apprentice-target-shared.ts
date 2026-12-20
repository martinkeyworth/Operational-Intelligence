// Apprentice target / RTB policy — pure, client-safe (Martin rule, 20 Dec 2026).
//
// An apprentice has NO weekly takings target and NO RTB (house rent). Target and
// RTB only start when the person moves to Junior Barber / Barber, and only from
// that move's effective date — never backdated.
//
// Role is effective-dated: person_attribute_history rows with attr "role" are the
// evidence. With no history the live barbers.role / is_apprentice flag is used.

import { computeRtb, type RtbResult } from "@/lib/rtb"

export type RoleEvent = { effectiveFrom: string; role: string }

export const APPRENTICE_NO_TARGET_TEXT =
  "Apprentice — no takings target and no RTB. Takings are recorded as actuals only."

export function isApprenticeRole(role: string | null | undefined): boolean {
  return !!role && /apprentice/i.test(role)
}

function shift(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Sun..Sat dates for a Saturday week ending. */
export function weekDays(weekEnding: string): string[] {
  return Array.from({ length: 7 }, (_, i) => shift(weekEnding, i - 6))
}

/**
 * Is the person an apprentice on `date`? Latest role event on/before the date
 * wins. Before the first event (i.e. before they joined) the first event's role
 * applies; with no events at all, the live flag decides.
 */
export function apprenticeOn(date: string, events: RoleEvent[], liveIsApprentice: boolean): boolean {
  if (events.length === 0) return liveIsApprentice
  const sorted = [...events].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
  let current = sorted[0]
  for (const e of sorted) if (e.effectiveFrom <= date) current = e
  return isApprenticeRole(current.role)
}

export type WeekTargetStatus =
  | { kind: "apprentice"; targetDays: 0; factor: 0; startsOn: null }
  | { kind: "full"; targetDays: 7; factor: 1; startsOn: null }
  /** Promoted mid-week: target + RTB from `startsOn` only. */
  | { kind: "partial"; targetDays: number; factor: number; startsOn: string }

export function weekTargetStatus(weekEnding: string, events: RoleEvent[], liveIsApprentice: boolean): WeekTargetStatus {
  const bearing = weekDays(weekEnding).filter((d) => !apprenticeOn(d, events, liveIsApprentice))
  if (bearing.length === 0) return { kind: "apprentice", targetDays: 0, factor: 0, startsOn: null }
  if (bearing.length === 7) return { kind: "full", targetDays: 7, factor: 1, startsOn: null }
  return { kind: "partial", targetDays: bearing.length, factor: bearing.length / 7, startsOn: bearing[0] }
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** Weekly target for the week: 0 while apprentice, pro-rata from the promotion date. */
export function effectiveWeeklyTarget(targetWeekly: number, status: WeekTargetStatus): number {
  return round2((Number(targetWeekly) || 0) * status.factor)
}

export type DayTakings = { date: string; cash: number; card: number }

export type RtbDue =
  | { due: false; reason: string; rtb: null }
  | { due: true; rtb: RtbResult; basis: "week" | "days-from-promotion"; reason: string }
  /** Partial week with no daily split — RTB cannot be split by date, so it is held for HR. */
  | { due: "held"; rtb: null; reason: string }

/**
 * RTB due for a week. Apprentice: none. Full barber week: the normal RTB on the
 * weekly cash + card. Promotion week: RTB on takings dated on/after the
 * promotion only (needs the daily split; otherwise held, never guessed).
 */
export function rtbDueForWeek(i: {
  status: WeekTargetStatus
  weekly: { cash: number; card: number }
  days?: DayTakings[]
  barberPct: number | null
  cardCap: number | null
}): RtbDue {
  if (i.status.kind === "apprentice") return { due: false, rtb: null, reason: APPRENTICE_NO_TARGET_TEXT }
  if (i.status.kind === "full")
    return {
      due: true,
      basis: "week",
      reason: "RTB on the week's cash + card",
      rtb: computeRtb({ cash: i.weekly.cash, card: i.weekly.card, barberPct: i.barberPct, cardCap: i.cardCap }),
    }
  const from = i.status.startsOn
  const days = (i.days ?? []).filter((d) => d.date >= from)
  if (!i.days || i.days.length === 0)
    return { due: "held", rtb: null, reason: `Promoted ${from}: RTB starts that day, but there's no daily split to apply it from — HR to review` }
  const cash = days.reduce((s, d) => s + (Number(d.cash) || 0), 0)
  const card = days.reduce((s, d) => s + (Number(d.card) || 0), 0)
  return {
    due: true,
    basis: "days-from-promotion",
    reason: `RTB on takings from ${from} only (promotion date, not backdated)`,
    rtb: computeRtb({ cash, card, barberPct: i.barberPct, cardCap: i.cardCap }),
  }
}

/** RTB-bearing headcount for a site's expected-RTB denominator (sum of factors). */
export function rtbHeadcount(statuses: WeekTargetStatus[]): number {
  return round2(statuses.reduce((s, x) => s + x.factor, 0))
}

/** Apprentice weeks are not chased for takings and need no target/RTB sign-off. */
export function expectedToReportTakings(status: WeekTargetStatus): boolean {
  return status.kind !== "apprentice"
}
