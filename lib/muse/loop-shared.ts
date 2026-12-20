import { factById, roundTo, type Fact, type FactPack } from "@/lib/muse/fact-pack-shared"
import type { ProposedAction } from "@/lib/muse/narrative-shared"

// ---------------------------------------------------------------------------
// Dedupe against open actions / RAID items
// ---------------------------------------------------------------------------

const STOP = new Set(["the", "a", "an", "to", "of", "and", "for", "in", "on", "at", "by", "with", "this", "week", "all"])
export function titleTokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  )
}
export function similarity(a: string, b: string): number {
  const A = titleTokens(a)
  const B = titleTokens(b)
  if (A.size === 0 || B.size === 0) return 0
  let inter = 0
  for (const t of A) if (B.has(t)) inter++
  return inter / (A.size + B.size - inter)
}

export type OpenItem = { ref: string; title: string }
export const DUPLICATE_THRESHOLD = 0.5

export function findDuplicate(title: string, open: OpenItem[]): OpenItem | null {
  let best: { item: OpenItem; s: number } | null = null
  for (const item of open) {
    const s = similarity(title, item.title)
    if (s >= DUPLICATE_THRESHOLD && (!best || s > best.s)) best = { item, s }
  }
  return best?.item ?? null
}

// ---------------------------------------------------------------------------
// Human approval gate: nothing enters the register without it.
// ---------------------------------------------------------------------------

export type ProposalReview =
  | { ok: true; key: string }
  | { ok: false; reason: "duplicate" | "missing-baseline" | "unknown-metric" | "not-approved"; detail: string }

export function proposalKey(packHash: string, a: ProposedAction): string {
  return `${packHash}:${a.baselineFactId}:${[...titleTokens(a.title)].sort().join("-")}`.slice(0, 160)
}

export function reviewProposal(
  a: ProposedAction,
  ctx: { pack: FactPack; open: OpenItem[]; approvedBy: string | null },
): ProposalReview {
  const baseline = factById(ctx.pack, a.baselineFactId)
  if (!baseline || baseline.missing) return { ok: false, reason: "missing-baseline", detail: a.baselineFactId }
  if (!factById(ctx.pack, a.successMetricFactId)) return { ok: false, reason: "unknown-metric", detail: a.successMetricFactId }
  const dup = findDuplicate(a.title, ctx.open)
  if (dup) return { ok: false, reason: "duplicate", detail: dup.ref }
  if (!ctx.approvedBy) return { ok: false, reason: "not-approved", detail: "Awaiting human approval" }
  return { ok: true, key: proposalKey(ctx.pack.hash, a) }
}

// ---------------------------------------------------------------------------
// Outcome evaluation vs baseline
// ---------------------------------------------------------------------------

export type Outcome = "worked" | "no-effect" | "harmful" | "not-done" | "too-early" | "insufficient-data"
export const OUTCOME_LABEL: Record<Outcome, string> = {
  worked: "Worked",
  "no-effect": "No effect",
  harmful: "Harmful",
  "not-done": "Not done",
  "too-early": "Review date not reached",
  "insufficient-data": "Insufficient data",
}

export function evaluateOutcome(input: {
  baseline: number | null
  current: number | null
  better: "up" | "down"
  completed: boolean
  todayISO: string
  reviewDate: string
  /** Minimum relative change (as a fraction) that counts as an effect. */
  threshold?: number
}): Outcome {
  if (input.todayISO < input.reviewDate) return "too-early"
  if (!input.completed) return "not-done"
  if (input.baseline === null || input.current === null) return "insufficient-data"
  const threshold = input.threshold ?? 0.02
  const base = Math.abs(input.baseline) || 1
  const change = (input.current - input.baseline) / base
  const signed = input.better === "up" ? change : -change
  if (signed >= threshold) return "worked"
  if (signed <= -threshold) return "harmful"
  return "no-effect"
}

// ---------------------------------------------------------------------------
// RAID coach focus: rank by exposure, age and dependency; may be empty.
// ---------------------------------------------------------------------------

export type RaidFocusInput = {
  ref: string
  title: string
  exposure: number
  ageDays: number
  dependents: number
  live: boolean
}

export function rankRaidFocus(items: RaidFocusInput[], opts: { minScore?: number; limit?: number } = {}): (RaidFocusInput & { score: number })[] {
  const minScore = opts.minScore ?? 6
  return items
    .filter((i) => i.live)
    .map((i) => ({ ...i, score: roundTo(i.exposure * 2 + Math.min(i.ageDays, 60) / 10 + i.dependents * 1.5, 2) }))
    .filter((i) => i.score >= minScore)
    .sort((a, b) => b.score - a.score || b.ageDays - a.ageDays || a.ref.localeCompare(b.ref))
    .slice(0, opts.limit ?? 5)
}

// ---------------------------------------------------------------------------
// Social → booking funnel
// ---------------------------------------------------------------------------

export const FUNNEL_STAGES = [
  { key: "social.posts", label: "Posts" },
  { key: "social.reach", label: "Reach" },
  { key: "social.engagement", label: "Engagement" },
  { key: "social.profile_actions", label: "Profile actions" },
  { key: "social.booking_clicks", label: "Booking clicks" },
  { key: "social.bookings", label: "Bookings from social" },
  { key: "social.revenue", label: "Revenue from social" },
] as const

export type FunnelView = {
  stages: { key: string; label: string; factId: string | null; value: number | null }[]
  conversions: { from: string; to: string; pct: number | null }[]
  attribution: "available" | "experimental" | "unavailable"
  reason: string
}

export function socialFunnel(pack: FactPack): FunnelView {
  const byKey = new Map<string, Fact>(pack.facts.map((f) => [f.key, f]))
  const stages = FUNNEL_STAGES.map((s) => {
    const f = byKey.get(s.key)
    return { key: s.key, label: s.label, factId: f?.id ?? null, value: f && !f.missing ? f.actual : null }
  })
  const conversions = stages.slice(1).map((s, i) => {
    const prev = stages[i]
    const pct = prev.value !== null && s.value !== null && prev.value > 0 ? roundTo((s.value / prev.value) * 100, 1) : null
    return { from: prev.label, to: s.label, pct }
  })
  const top = stages.slice(0, 4).every((s) => s.value !== null)
  const bottom = stages.slice(4).every((s) => s.value !== null)
  if (top && bottom)
    return { stages, conversions, attribution: "available", reason: "Every funnel stage has data for this period." }
  if (top && stages[4].value !== null)
    return { stages, conversions, attribution: "experimental", reason: "Booking clicks are tracked but bookings and revenue are not yet linked to social sources." }
  return {
    stages,
    conversions,
    attribution: "unavailable",
    reason: "Attribution unavailable: social activity is not yet linked to bookings or revenue, so no revenue effect is claimed.",
  }
}
