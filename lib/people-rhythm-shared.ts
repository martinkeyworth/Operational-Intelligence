// Item 10: people rhythm. Pure, client-safe, tested.
// Reuses 1-2-1s (monthly, auto-scheduled), 360 cycles, learning plans and
// holiday. Only the scheduling/due rules for the combined view live here.

export const ONE_TO_ONE_EVERY_DAYS = 28
export const ONE_TO_ONE_GRACE_DAYS = 7
export const LEARNING_REVIEW_EVERY_DAYS = 90

export type RhythmOwner = "manager" | "coo" | "hr"
export type RhythmState = "done" | "due" | "overdue" | "not-set"

export type RhythmLine = {
  area: "1-2-1" | "360" | "learning" | "holiday"
  owner: RhythmOwner
  dueOn: string | null
  state: RhythmState
  detail: string
  proof: string | null
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Next 1-2-1 due 28 days after the last completed one; overdue after a 7-day grace. */
export function oneToOneLine(lastCompleted: string | null, nextScheduled: string | null, today: string): RhythmLine {
  if (nextScheduled && nextScheduled.slice(0, 10) >= today) {
    return { area: "1-2-1", owner: "manager", dueOn: nextScheduled.slice(0, 10), state: "due", detail: "Scheduled", proof: lastCompleted }
  }
  if (!lastCompleted) {
    return { area: "1-2-1", owner: "manager", dueOn: null, state: nextScheduled ? "overdue" : "not-set",
      detail: nextScheduled ? "Scheduled date passed, not completed" : "No 1-2-1 on record", proof: null }
  }
  const due = addDays(lastCompleted, ONE_TO_ONE_EVERY_DAYS)
  const state: RhythmState = today <= due ? "done" : today <= addDays(due, ONE_TO_ONE_GRACE_DAYS) ? "due" : "overdue"
  return { area: "1-2-1", owner: "manager", dueOn: due, state, detail: `Last held ${lastCompleted.slice(0, 10)}`, proof: lastCompleted }
}

export function threeSixtyLine(cycle: { status: string; dueOn: string | null; completedAt: string | null } | null, today: string): RhythmLine {
  if (!cycle) return { area: "360", owner: "coo", dueOn: null, state: "not-set", detail: "No 360 cycle this period", proof: null }
  if (cycle.completedAt) return { area: "360", owner: "coo", dueOn: cycle.dueOn, state: "done", detail: "Completed", proof: cycle.completedAt }
  const overdue = !!cycle.dueOn && today > cycle.dueOn
  return { area: "360", owner: "coo", dueOn: cycle.dueOn, state: overdue ? "overdue" : "due", detail: `Cycle ${cycle.status}`, proof: null }
}

export function learningLine(lastReviewedAt: string | null, today: string): RhythmLine {
  if (!lastReviewedAt) return { area: "learning", owner: "manager", dueOn: null, state: "not-set", detail: "No learning plan review", proof: null }
  const due = addDays(lastReviewedAt, LEARNING_REVIEW_EVERY_DAYS)
  return { area: "learning", owner: "manager", dueOn: due, state: today > due ? "overdue" : "done",
    detail: `Plan reviewed ${lastReviewedAt.slice(0, 10)}`, proof: lastReviewedAt }
}

/**
 * Year-end holiday risk: from 1 October, more than half the allowance still
 * untaken and unbooked is flagged for HR to plan (facts, not a score).
 */
export function holidayLine(input: { allowance: number; used: number; today: string }): RhythmLine {
  const left = Math.max(0, input.allowance - input.used)
  const yearEnd = `${input.today.slice(0, 4)}-12-31`
  const risk = input.today.slice(5) >= "10-01" && input.allowance > 0 && left > input.allowance / 2
  return {
    area: "holiday", owner: "hr", dueOn: yearEnd,
    state: risk ? "overdue" : "done",
    detail: `${left} of ${input.allowance} days left${risk ? " (more than half untaken after 1 Oct)" : ""}`,
    proof: null,
  }
}
