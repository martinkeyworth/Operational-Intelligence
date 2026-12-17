// Stage 11 derived KPIs. Pure, client-safe, tested.
// Screens only ever render DerivedKpi values: each carries its source, as-of,
// freshness, period comparison and the record IDs behind it.

import { feedForMetric, type FeedArea } from "./registry-shared"
import type { FeedHealth } from "./freshness-shared"
import type { BrandBucket } from "@/lib/brands/brand-shared"

export type KpiFormat = "int" | "rating" | "pct" | "decimal"
export type KpiAgg = "sum" | "mean" | "weighted" | "count-events"

export type KpiDef = {
  key: string
  label: string
  area: FeedArea
  /** Metric the value is read from (equals key except for event counts). */
  metric: string
  agg: KpiAgg
  /** For weighted means (e.g. rating weighted by review count across sites). */
  weightMetric?: string
  format: KpiFormat
  /** "up" when a rise is good, "down" when a fall is good. */
  better?: "up" | "down"
  help?: string
}

const k = (area: FeedArea, key: string, label: string, format: KpiFormat = "int", agg: KpiAgg = "sum", extra: Partial<KpiDef> = {}): KpiDef => ({
  key,
  label,
  area,
  metric: key,
  agg,
  format,
  better: "up",
  ...extra,
})

export const KPIS: KpiDef[] = [
  // Mario: customer
  k("customer", "google.rating", "Google rating", "rating", "weighted", { weightMetric: "google.review_count" }),
  k("customer", "google.review_count", "Google reviews (total)"),
  k("customer", "google.new_reviews_7d", "New Google reviews (7 days)"),
  k("customer", "google.response_rate", "Google reviews replied to", "pct", "mean"),
  k("customer", "ig.followers", "Instagram followers"),
  k("customer", "ig.posts_7d", "Instagram posts (7 days)"),
  k("customer", "ig.engagement_7d", "Instagram engagement (7 days)"),
  k("customer", "ig.reach_1d", "Instagram reach (1 day)"),
  k("customer", "fb.followers", "Facebook followers"),
  k("customer", "fb.rating", "Facebook recommendation rating", "rating", "weighted", { weightMetric: "fb.rating_count" }),
  k("customer", "fb.posts_7d", "Facebook posts (7 days)"),
  k("customer", "fb.engagement_1d", "Facebook post engagement (1 day)"),
  k("customer", "threads.followers", "Threads followers"),
  k("customer", "threads.views_1d", "Threads views (1 day)"),
  k("customer", "tiktok.followers", "TikTok followers"),
  k("customer", "tiktok.videos", "TikTok videos"),
  k("customer", "tiktok.likes", "TikTok likes"),
  k("customer", "wix.contacts", "Wix contacts"),
  k("customer", "wix.bookings_7d", "Wix bookings (7 days)"),
  k("customer", "wix.orders_7d", "Wix orders (7 days)"),
  k("customer", "wix.form_submissions", "Wix form submissions (period)", "int", "count-events", { metric: "wix.form_submission" }),
  k("customer", "youtube.subscribers", "YouTube subscribers"),
  k("customer", "youtube.views", "YouTube channel views (lifetime)"),
  k("customer", "youtube.videos_published_7d", "YouTube videos published (7 days)"),
  k("customer", "youtube.recent_video_views", "Views on last-7-day videos"),
  k("customer", "youtube.recent_video_engagement", "Engagement on last-7-day videos"),
  k("customer", "youtube.watch_minutes_7d", "YouTube watch time (minutes, 7 days)"),
  k("customer", "youtube.days_since_upload", "Days since last YouTube upload", "int", "mean", { better: "down" }),
  k("customer", "booksy.rating", "Booksy rating", "rating", "mean"),
  k("customer", "booksy.review_count", "Booksy reviews"),
  k("customer", "customer.open_signals", "Open customer-loop items", "int", "sum", { better: "down" }),
  // Ravi: training
  k("training", "training.completions_30d", "Training completions (30 days)"),
  k("training", "training.overdue", "Overdue training items", "int", "sum", { better: "down" }),
  k("training", "training.active_learners", "Active learners"),
  k("training", "training.content_published_30d", "Courses published (30 days)"),
  k("training", "training.assessments_passed", "Assessments passed (month)"),
  k("training", "linkedin.posts", "LinkedIn posts (training/brand content)"),
  // Luke: people
  k("people", "people.headcount", "Headcount"),
  k("people", "people.fte", "FTE", "decimal"),
  k("people", "people.onboarding", "In onboarding"),
  k("people", "people.leavers_pending", "Leaving or suspended", "int", "sum", { better: "down" }),
  k("people", "people.hr_gaps", "HR record gaps", "int", "sum", { better: "down" }),
  k("people", "people.confirmation_rate", "Payslip confirmation completion", "pct"),
  k("people", "people.splits_set", "Barbers with a profit split set"),
  k("people", "people.candidates_open", "Open recruitment candidates"),
  k("people", "people.jobs_open", "Open job postings"),
  k("people", "linkedin.followers", "LinkedIn followers"),
  // Cosmin: ops
  k("ops", "ops.feeds_fresh", "External feeds fresh", "pct"),
  k("ops", "ops.stale_feeds", "Feeds stale, failing or disconnected", "int", "sum", { better: "down" }),
  k("ops", "ops.queue_backlog", "Intake queue backlog", "int", "sum", { better: "down" }),
  k("ops", "ops.queue_dead", "Dead-lettered intake items", "int", "sum", { better: "down" }),
  k("ops", "ops.compliance_open", "Open automation/compliance exceptions", "int", "sum", { better: "down" }),
  k("ops", "ops.cadence_attested_30d", "Cadence attestations (30 days)"),
]

/** Martin's cross-area rollup: a fixed selection of each area's headline KPIs. */
export const STRATEGY_KEYS = [
  "google.rating",
  "google.new_reviews_7d",
  "ig.followers",
  "wix.bookings_7d",
  "customer.open_signals",
  "training.completions_30d",
  "training.overdue",
  "people.headcount",
  "people.fte",
  "people.confirmation_rate",
  "linkedin.followers",
  "ops.feeds_fresh",
  "ops.compliance_open",
] as const

export const kpiByKey = (key: string) => KPIS.find((d) => d.key === key)

export function kpisForArea(area: FeedArea): KpiDef[] {
  if (area === "strategy") return STRATEGY_KEYS.map((key) => kpiByKey(key)).filter((d): d is KpiDef => !!d)
  return KPIS.filter((d) => d.area === area)
}

/** Manual entry is allowed only where the KPI's source has no API or intake path. */
export function manualAllowed(def: KpiDef): boolean {
  return feedForMetric(def.metric)?.status === "manual"
}

// ---- inputs ----------------------------------------------------------------

export type MetricRecord = {
  id: number
  source: string
  kind: "metric" | "event"
  metric: string
  dimension: string
  value: number
  asOf: string
  receivedAt: string
}

export type ManualValue = {
  id: number
  kpiKey: string
  value: number
  asOf: string
  /** Date (YYYY-MM-DD) after which the value expires to stale. */
  reviewBy: string
  ownerEmail: string
  reasonNoApi: string
  sourceNote: string
  enteredByName: string
  supersededById: number | null
}

export type InternalValue = {
  key: string
  value: number | null
  previous: number | null
  asOf: string
  refs: string[]
  note?: string
}

export type KpiFreshness = "live" | "fresh" | "stale" | "failing" | "awaiting-data" | "not-connected" | "manual" | "manual-expired" | "no-source"

export const FRESHNESS_LABEL: Record<KpiFreshness, string> = {
  live: "Live",
  fresh: "Fresh",
  stale: "Stale",
  failing: "Feed failing",
  "awaiting-data": "Awaiting first data",
  "not-connected": "Not connected",
  manual: "Manual",
  "manual-expired": "Manual (expired)",
  "no-source": "No data",
}

export type DerivedKpi = {
  key: string
  label: string
  area: FeedArea
  format: KpiFormat
  better: "up" | "down"
  value: number | null
  previous: number | null
  delta: number | null
  origin: "feed" | "manual" | "internal" | "none"
  sourceLabel: string
  asOf: string | null
  freshness: KpiFreshness
  /** "rec:<id>", "manual:<id>" or internal refs, for drill-down. */
  refs: string[]
  note?: string
}

export type DeriveContext = {
  nowMs: number
  periodDays: number
  /** Health of the KPI's source feed. */
  health: FeedHealth
  sourceLabel: string
  staleAfterMinutes: number
  records: readonly MetricRecord[]
  /** Records of the weight metric, for weighted means. */
  weightRecords?: readonly MetricRecord[]
  manual: readonly ManualValue[]
  internal?: InternalValue
  todayISO: string
}

const DAY_MS = 86_400_000

function latestPerDimension(rows: readonly MetricRecord[], atMs: number): Map<string, MetricRecord> {
  const out = new Map<string, MetricRecord>()
  for (const r of rows) {
    const t = Date.parse(r.asOf)
    if (t > atMs) continue
    const cur = out.get(r.dimension)
    if (!cur || t > Date.parse(cur.asOf) || (t === Date.parse(cur.asOf) && Date.parse(r.receivedAt) > Date.parse(cur.receivedAt))) {
      out.set(r.dimension, r)
    }
  }
  return out
}

type Point = { value: number; asOf: string; refs: string[] } | null

function aggregateAt(def: KpiDef, ctx: DeriveContext, atMs: number): Point {
  if (def.agg === "count-events") {
    const from = atMs - ctx.periodDays * DAY_MS
    const hits = ctx.records.filter((r) => r.kind === "event" && Date.parse(r.asOf) > from && Date.parse(r.asOf) <= atMs)
    const anyBefore = ctx.records.some((r) => Date.parse(r.asOf) <= atMs)
    if (!anyBefore) return null
    const asOf = hits.reduce((m, r) => (r.asOf > m ? r.asOf : m), new Date(Math.min(atMs, latestAny(ctx.records, atMs))).toISOString())
    return { value: hits.length, asOf, refs: hits.map((r) => `rec:${r.id}`) }
  }
  const latest = [...latestPerDimension(ctx.records, atMs).values()]
  if (latest.length === 0) return null
  // The figure is only as current as its oldest contributing dimension.
  const asOf = latest.reduce((m, r) => (r.asOf < m ? r.asOf : m), latest[0].asOf)
  const refs = latest.map((r) => `rec:${r.id}`)
  if (def.agg === "sum") return { value: latest.reduce((s, r) => s + r.value, 0), asOf, refs }
  if (def.agg === "mean") return { value: latest.reduce((s, r) => s + r.value, 0) / latest.length, asOf, refs }
  const weights = latestPerDimension(ctx.weightRecords ?? [], atMs)
  let num = 0
  let den = 0
  for (const r of latest) {
    const w = weights.get(r.dimension)?.value ?? 0
    num += r.value * w
    den += w
  }
  if (den === 0) return { value: latest.reduce((s, r) => s + r.value, 0) / latest.length, asOf, refs }
  return { value: num / den, asOf, refs: [...refs, ...[...weights.values()].map((r) => `rec:${r.id}`)] }
}

function latestAny(rows: readonly MetricRecord[], atMs: number): number {
  let m = 0
  for (const r of rows) {
    const t = Date.parse(r.asOf)
    if (t <= atMs && t > m) m = t
  }
  return m
}

function activeManual(manual: readonly ManualValue[], atMs: number): ManualValue | null {
  let best: ManualValue | null = null
  for (const m of manual) {
    if (m.supersededById !== null) continue
    if (Date.parse(m.asOf) > atMs) continue
    if (!best || m.asOf > best.asOf || (m.asOf === best.asOf && m.id > best.id)) best = m
  }
  return best
}

export const manualExpired = (m: ManualValue, todayISO: string) => m.reviewBy < todayISO

export function deriveKpi(def: KpiDef, ctx: DeriveContext): DerivedKpi {
  const base = { key: def.key, label: def.label, area: def.area, format: def.format, better: def.better ?? "up" } as const

  if (ctx.internal) {
    const i = ctx.internal
    return {
      ...base,
      value: i.value,
      previous: i.previous,
      delta: i.value !== null && i.previous !== null ? i.value - i.previous : null,
      origin: i.value === null ? "none" : "internal",
      sourceLabel: ctx.sourceLabel,
      asOf: i.asOf,
      freshness: i.value === null ? "no-source" : "live",
      refs: i.refs,
      note: i.note,
    }
  }

  const prevAt = ctx.nowMs - ctx.periodDays * DAY_MS
  const feedNow = aggregateAt(def, ctx, ctx.nowMs)
  const feedPrev = aggregateAt(def, ctx, prevAt)
  const manNow = activeManual(ctx.manual, ctx.nowMs)
  const manPrev = activeManual(ctx.manual, prevAt)

  // Manual never overrides feed data that is as fresh or fresher.
  const useManual = !!manNow && (!feedNow || Date.parse(manNow.asOf) > Date.parse(feedNow.asOf))
  if (useManual && manNow) {
    const prev = feedPrev && (!manPrev || Date.parse(feedPrev.asOf) >= Date.parse(manPrev.asOf)) ? feedPrev.value : (manPrev?.value ?? null)
    return {
      ...base,
      value: manNow.value,
      previous: prev,
      delta: prev !== null ? manNow.value - prev : null,
      origin: "manual",
      sourceLabel: `Manual: ${manNow.sourceNote}`,
      asOf: manNow.asOf,
      freshness: manualExpired(manNow, ctx.todayISO) ? "manual-expired" : "manual",
      refs: [`manual:${manNow.id}`],
      note: `Entered by ${manNow.enteredByName}. No API: ${manNow.reasonNoApi}. Review by ${manNow.reviewBy}.`,
    }
  }

  if (feedNow) {
    const ageMin = (ctx.nowMs - Date.parse(feedNow.asOf)) / 60_000
    let freshness: KpiFreshness = ctx.health === "failing" ? "failing" : "fresh"
    if (freshness === "fresh" && (ageMin > ctx.staleAfterMinutes || ctx.health === "stale" || ctx.health === "not-connected")) freshness = "stale"
    return {
      ...base,
      value: feedNow.value,
      previous: feedPrev?.value ?? null,
      delta: feedPrev ? feedNow.value - feedPrev.value : null,
      origin: "feed",
      sourceLabel: ctx.sourceLabel,
      asOf: feedNow.asOf,
      freshness,
      refs: feedNow.refs,
    }
  }

  const freshness: KpiFreshness =
    ctx.health === "not-connected" ? "not-connected" : ctx.health === "awaiting-data" ? "awaiting-data" : ctx.health === "failing" ? "failing" : "no-source"
  return { ...base, value: null, previous: null, delta: null, origin: "none", sourceLabel: ctx.sourceLabel, asOf: null, freshness, refs: [] }
}

// ---- brand separation (Stage 14) ---------------------------------------------

/**
 * How a KPI is split by brand. "by-dimension": each record's dimension
 * resolves to a brand (site, channel, account). Otherwise the KPI belongs to
 * exactly one bucket: people/HR function KPIs → HR, training → Training,
 * ops/feed health → group.
 */
export type KpiBrandRule = { mode: "by-dimension" } | { mode: "fixed"; bucket: BrandBucket }

export function kpiBrandRule(def: KpiDef): KpiBrandRule {
  if (def.area === "customer") return { mode: "by-dimension" }
  if (def.key.startsWith("linkedin.")) return { mode: "fixed", bucket: "group" }
  if (def.area === "people") return { mode: "fixed", bucket: "hr" }
  if (def.area === "training") return { mode: "fixed", bucket: "training" }
  return { mode: "fixed", bucket: "group" }
}

/** Sums and event counts add up across brands; means and ratings do not, so they are compared but not reconciled. */
export const additive = (def: KpiDef) => def.agg === "sum" || def.agg === "count-events"

export type BrandedKpi = {
  key: string
  rule: KpiBrandRule
  additive: boolean
  total: DerivedKpi
  byBucket: Partial<Record<BrandBucket, DerivedKpi>>
  /** For additive KPIs: brand + group + unmapped values equal the total (null when not applicable). */
  reconciled: boolean | null
}

export function deriveKpiByBrand(def: KpiDef, ctx: DeriveContext, bucketOf: (r: MetricRecord) => BrandBucket): BrandedKpi {
  const rule = kpiBrandRule(def)
  const total = deriveKpi(def, ctx)
  const byBucket: Partial<Record<BrandBucket, DerivedKpi>> = {}
  if (rule.mode === "fixed" || ctx.internal) {
    const bucket = rule.mode === "fixed" ? rule.bucket : "group"
    byBucket[bucket] = total
    return { key: def.key, rule, additive: additive(def), total, byBucket, reconciled: additive(def) ? true : null }
  }
  const groups = new Map<BrandBucket, MetricRecord[]>()
  for (const r of ctx.records) groups.set(bucketOf(r), [...(groups.get(bucketOf(r)) ?? []), r])
  // Manual values are brand-tagged by their own row; untagged manual stays at total level only.
  for (const [bucket, recs] of groups) {
    const dims = new Set(recs.map((r) => r.dimension))
    byBucket[bucket] = deriveKpi(def, {
      ...ctx,
      records: recs,
      weightRecords: ctx.weightRecords?.filter((w) => dims.has(w.dimension)),
      manual: [],
    })
  }
  let reconciled: boolean | null = null
  if (additive(def) && total.origin === "feed") {
    const sum = Object.values(byBucket).reduce((s, d) => s + (d?.value ?? 0), 0)
    reconciled = Math.abs(sum - (total.value ?? 0)) < 1e-6
  }
  return { key: def.key, rule, additive: additive(def), total, byBucket, reconciled }
}

/** Shows a value only when it can be trusted as current; stale/expired values keep their label. */
export function formatKpi(value: number | null, format: KpiFormat): string {
  if (value === null || !Number.isFinite(value)) return "—"
  switch (format) {
    case "rating":
      return value.toFixed(2)
    case "pct":
      return `${Math.round(value)}%`
    case "decimal":
      return value.toFixed(1)
    default:
      return Math.round(value).toLocaleString("en-GB")
  }
}

export function formatDelta(d: DerivedKpi): string | null {
  if (d.delta === null) return null
  const sign = d.delta > 0 ? "+" : d.delta < 0 ? "−" : "±"
  const abs = Math.abs(d.delta)
  const body = d.format === "pct" ? `${Math.round(abs)} pts` : d.format === "rating" ? abs.toFixed(2) : d.format === "decimal" ? abs.toFixed(1) : Math.round(abs).toLocaleString("en-GB")
  return `${sign}${body}`
}

/** Manual fallback validation: only for manual-only KPIs, with every provenance field present. */
export function manualEntryError(
  def: KpiDef | undefined,
  input: { value: number; asOf: string; reviewBy: string; reasonNoApi: string; sourceNote: string },
  todayISO: string,
): string | null {
  if (!def) return "Unknown KPI."
  if (!manualAllowed(def)) return "This KPI has an API or intake path, so manual entry is not allowed."
  if (!Number.isFinite(input.value) || input.value < 0 || input.value > 1e9) return "Enter a non-negative number."
  if (def.format === "rating" && input.value > 5) return "Ratings are out of 5."
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.asOf) || input.asOf > todayISO) return "As-of must be a date no later than today."
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.reviewBy) || input.reviewBy <= todayISO) return "Review-by must be a future date."
  if (input.reviewBy > addDays(input.asOf, 92)) return "Review-by can be at most 92 days after the as-of date."
  if (input.reasonNoApi.trim().length < 5) return "Say why there is no API for this figure."
  if (input.sourceNote.trim().length < 3 || input.sourceNote.length > 300) return "Add a source note (where the figure was read)."
  return null
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
