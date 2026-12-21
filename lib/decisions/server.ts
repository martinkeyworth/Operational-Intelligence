import "server-only"
import type { AccessUser } from "@/lib/access-types"
import { LEADERS, MARTIN, isYmd, viewAll, type DecisionView } from "@/lib/decisions/decision-shared"
import { SEED_DECISIONS } from "@/lib/decisions/seed-shared"
import { loadEvents, storeMode } from "@/lib/decisions/store"

export function canSeeDecisions(user: AccessUser): boolean {
  const e = user.email.toLowerCase()
  return user.canViewDashboard || e === MARTIN || (LEADERS as readonly string[]).includes(e)
}

/** "now" for status. ?asOf=YYYY-MM-DD simulates a later date for the view only; writes always use the real time. */
export function resolveNow(asOf: string | undefined): { now: Date; simulated: string | null } {
  if (asOf && isYmd(asOf)) return { now: new Date(`${asOf}T12:00:00Z`), simulated: asOf }
  return { now: new Date(), simulated: null }
}

export async function loadDecisionViews(user: AccessUser, now: Date): Promise<{ views: DecisionView[]; events: Awaited<ReturnType<typeof loadEvents>>; mode: ReturnType<typeof storeMode> }> {
  const events = await loadEvents(user.id)
  return { views: viewAll(SEED_DECISIONS, events, now), events, mode: storeMode() }
}
