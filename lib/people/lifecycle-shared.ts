// Guarded lifecycle: candidate → offer → onboarding → active → suspended →
// leaver → alumni, with suspended → active reinstatement and alumni →
// candidate/onboarding rehire (a new episode on the same person record).

import { addDays, isIsoDate, type AuditRecord, type ISODate, type LifecycleEvent, type LifecycleState } from "./types"
import { REASON_MIN } from "./history-shared"

export const TRANSITIONS: Record<LifecycleState, LifecycleState[]> = {
  candidate: ["offer"],
  offer: ["onboarding"],
  onboarding: ["active"],
  active: ["suspended", "leaver"],
  suspended: ["active", "leaver"],
  leaver: ["alumni"],
  alumni: ["candidate", "onboarding"],
}

export const STATE_LABEL: Record<LifecycleState, string> = {
  candidate: "Candidate",
  offer: "Offer",
  onboarding: "Onboarding",
  active: "Active",
  suspended: "Suspended",
  leaver: "Leaver",
  alumni: "Alumni",
}

export function eventsFor(events: readonly LifecycleEvent[], personId: string): LifecycleEvent[] {
  return events
    .filter((e) => e.personId === personId)
    .sort((a, b) => (a.effectiveDate === b.effectiveDate ? a.at.localeCompare(b.at) : a.effectiveDate < b.effectiveDate ? -1 : 1))
}

export function stateAsOf(
  events: readonly LifecycleEvent[],
  personId: string,
  date: ISODate,
): { state: LifecycleState; episode: number; since: ISODate } | null {
  let cur: LifecycleEvent | null = null
  for (const e of eventsFor(events, personId)) {
    if (e.effectiveDate > date) break
    cur = e
  }
  return cur ? { state: cur.to, episode: cur.episode, since: cur.effectiveDate } : null
}

export type TransitionInput = { personId: string; to: LifecycleState; effectiveDate: ISODate; reason: string; actorId: string }

/** Why a transition must be refused, or null. Server-side guard. */
export function validateTransition(
  events: readonly LifecycleEvent[],
  input: TransitionInput,
  ctx: { today: ISODate; actorIsHr: boolean; activationBlock?: string | null },
): string | null {
  if (!ctx.actorIsHr) return "Only HR can move someone through the lifecycle."
  if (!isIsoDate(input.effectiveDate)) return "Enter a valid effective date."
  if (!input.actorId) return "The person making the change is required."
  if (!input.reason || input.reason.trim().length < REASON_MIN) return `Give a reason (at least ${REASON_MIN} characters).`
  if (input.effectiveDate > addDays(ctx.today, 180)) return "Effective date is more than six months away."
  const history = eventsFor(events, input.personId)
  const last = history[history.length - 1]
  if (!last) return input.to === "candidate" ? null : "A new person starts as a candidate."
  const allowed = TRANSITIONS[last.to]
  if (!allowed.includes(input.to))
    return `Can't go from ${STATE_LABEL[last.to]} to ${STATE_LABEL[input.to]}. Allowed next: ${allowed.map((s) => STATE_LABEL[s]).join(", ")}.`
  if (input.effectiveDate < last.effectiveDate)
    return `Effective date overlaps the current ${STATE_LABEL[last.to]} state (from ${last.effectiveDate}). Backdating behind it isn't allowed.`
  if (input.to === "active" && last.to === "onboarding" && ctx.activationBlock) return ctx.activationBlock
  return null
}

export function applyTransition(
  events: readonly LifecycleEvent[],
  input: TransitionInput,
  id: string,
  at: string,
): { events: LifecycleEvent[]; event: LifecycleEvent; audit: AuditRecord; newEpisode: boolean } {
  const history = eventsFor(events, input.personId)
  const last = history[history.length - 1] ?? null
  const newEpisode = last?.to === "alumni"
  const episode = last ? (newEpisode ? last.episode + 1 : last.episode) : 1
  const event: LifecycleEvent = {
    id,
    personId: input.personId,
    episode,
    from: last?.to ?? null,
    to: input.to,
    effectiveDate: input.effectiveDate,
    reason: input.reason.trim(),
    actorId: input.actorId,
    at,
  }
  return {
    events: [...events, event],
    event,
    newEpisode,
    audit: {
      entity: "people_lifecycle_event",
      entityId: id,
      personId: input.personId,
      action: `lifecycle-${input.to}`,
      before: last?.to ?? null,
      after: input.to,
      effectiveDate: input.effectiveDate,
      reason: event.reason,
      actorId: input.actorId,
      at,
    },
  }
}
