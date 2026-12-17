// Stage 11 freshness + exception routing. Pure, client-safe, tested.

import { AREA_OWNERS, type FeedDef } from "./registry-shared"

export type FeedHealth = "fresh" | "stale" | "failing" | "awaiting-data" | "not-connected" | "manual" | "internal"

export const HEALTH_LABEL: Record<FeedHealth, string> = {
  fresh: "Fresh",
  stale: "Stale",
  failing: "Failing",
  "awaiting-data": "Connected, no data yet",
  "not-connected": "Not connected",
  manual: "Manual only",
  internal: "Live (internal)",
}

export type FeedFacts = {
  connected: boolean
  /** Newest as-of across this feed's records, or null when none. */
  lastAsOf: string | null
  /** When the connection was first seen working (first record or first run), for "awaiting data" ageing. */
  connectedSince: string | null
  /** Consecutive failed runs (adapter) plus dead-lettered intake items in the last 24h. */
  recentFailures: number
}

export const FAILING_AFTER = 2

export function feedHealth(feed: FeedDef, f: FeedFacts, nowMs: number): FeedHealth {
  if (feed.kind === "internal") return "internal"
  if (feed.status === "manual" || feed.status === "not-viable") return "manual"
  if (!f.connected && !f.lastAsOf) return "not-connected"
  if (f.recentFailures >= FAILING_AFTER) return "failing"
  if (!f.lastAsOf) return "awaiting-data"
  const ageMin = (nowMs - Date.parse(f.lastAsOf)) / 60_000
  if (!f.connected) return "stale"
  return ageMin > feed.staleAfterMinutes ? "stale" : "fresh"
}

export type FeedException = {
  feedId: string
  kind: "stale" | "failing" | "not-connected" | "awaiting-data"
  severity: "info" | "warn" | "bad"
  /** Lower-cased recipients: the feed owner, plus the COO for every ops-visible problem. */
  routeTo: string[]
  detail: string
}

const COO = AREA_OWNERS.ops.email

/**
 * Every unhealthy external feed raises one exception to its owner and the COO.
 * Nothing goes silently stale. Manual-only feeds are covered by manual-value expiry instead.
 */
export function feedException(feed: FeedDef, health: FeedHealth, f: FeedFacts, nowMs: number): FeedException | null {
  if (health === "fresh" || health === "internal" || health === "manual") return null
  const owner = AREA_OWNERS[feed.owner].email
  const routeTo = [...new Set([owner, COO])]
  const age = f.lastAsOf ? ageText(nowMs - Date.parse(f.lastAsOf)) : null
  switch (health) {
    case "not-connected":
      return { feedId: feed.id, kind: "not-connected", severity: "info", routeTo, detail: `${feed.label} is not connected. ${feed.statusReason}` }
    case "awaiting-data":
      return { feedId: feed.id, kind: "awaiting-data", severity: "warn", routeTo, detail: `${feed.label} is connected but has not delivered any data yet.` }
    case "failing":
      return { feedId: feed.id, kind: "failing", severity: "bad", routeTo, detail: `${feed.label} has failed ${f.recentFailures} times in a row.` }
    case "stale":
      return { feedId: feed.id, kind: "stale", severity: "bad", routeTo, detail: `${feed.label} last reported data ${age} ago (expected every ${ageText(feed.cadenceMinutes * 60_000)}).` }
  }
}

export function ageText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.round(min / 60)
  if (h < 48) return `${h} h`
  return `${Math.round(h / 24)} days`
}

export function exceptionsFor(recipientEmail: string, all: readonly FeedException[]): FeedException[] {
  const e = recipientEmail.trim().toLowerCase()
  return all.filter((x) => x.routeTo.includes(e))
}
