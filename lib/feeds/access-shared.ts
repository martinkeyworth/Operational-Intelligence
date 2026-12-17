// Stage 11 feed/KPI access. Pure, client-safe, tested. Enforced server-side by
// every /feeds page, server action and the drill-down; intake never reads.

import type { RuleUser } from "../access-rules"
import { AREA_OWNERS, FEED_AREAS, type FeedArea } from "./registry-shared"

const emailOf = (u: { email?: string | null }) => (u.email ?? "").trim().toLowerCase()

/** Owners (Martin, Cosmin) see every area; each area owner sees their own; nobody else sees KPIs here. */
export function canSeeArea(u: RuleUser, area: FeedArea): boolean {
  if (!u.isCompany) return false
  if (u.isOwner) return true
  if (emailOf(u) === AREA_OWNERS[area].email) return true
  if (area === "people" && u.isHrLead) return true
  return false
}

export const visibleAreas = (u: RuleUser): FeedArea[] => FEED_AREAS.filter((a) => canSeeArea(u, a))

export const canSeeFeeds = (u: RuleUser) => visibleAreas(u).length > 0

/** Feed and queue health across all sources: the COO, plus the other owner. */
export const canSeeFeedHealth = (u: RuleUser) => canSeeArea(u, "ops")

/** Strategy rollup: Martin, plus Cosmin as the other owner. */
export const canSeeStrategy = (u: RuleUser) => canSeeArea(u, "strategy")

/** Manual fallback entry for an area's KPIs: that area's owner, or an owner. */
export const canEnterManual = (u: RuleUser, area: FeedArea) => canSeeArea(u, area)

/** Replaying failed intake: ops (COO) only. */
export const canReplayQueue = (u: RuleUser) => canSeeFeedHealth(u)
