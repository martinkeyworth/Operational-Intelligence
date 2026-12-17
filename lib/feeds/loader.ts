import "server-only"
import { sql } from "drizzle-orm"
import { connection, FEEDS, feedForMetric, type FeedArea, type FeedDef } from "./registry-shared"
import { feedException, feedHealth, type FeedException, type FeedFacts, type FeedHealth } from "./freshness-shared"
import { deriveKpiByBrand, kpiByKey, kpisForArea, type BrandedKpi, type DerivedKpi, type InternalValue, type ManualValue, type MetricRecord } from "./kpi-shared"
import { dimensionBucket, indexMappings, indexSites, type BrandMapping, type SiteBrandIndex, type SiteInfo } from "@/lib/brands/brand-shared"
import { hasEnv, rows, stage11SchemaReady } from "./schema"
import { londonToday } from "@/lib/pay-rates"
import { loadLivePeople } from "@/lib/people/live"
import { computeKpis } from "@/lib/people/kpi-shared"

const DAY_MS = 86_400_000
export const PERIOD_DAYS = 7

export type FeedState = {
  feed: FeedDef
  health: FeedHealth
  facts: FeedFacts
  via: "adapter" | "watcher" | "internal" | null
  missing: string[]
  lastRun: { at: string; ok: boolean | null; error: string | null } | null
  exception: FeedException | null
}

export type QueueRow = { id: number; source: string; state: string; attempts: number; lastError: string | null; receivedAt: string; nextAttemptAt: string | null }

export type FeedsOverview = {
  ready: boolean
  nowMs: number
  todayISO: string
  feeds: FeedState[]
  exceptions: FeedException[]
  queue: { counts: Record<string, number>; problems: QueueRow[] }
  kpis: DerivedKpi[]
  manual: ManualValue[]
  /** Same KPIs split by brand bucket (Stage 14). */
  branded: BrandedKpi[]
  /** Accepted feed records whose dimension resolves to no brand; they wait in the unmapped queue. */
  unmappedRecords: number
  mappingConflicts: string[]
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v))

async function safe<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    console.error(`[feeds] ${label} failed`, e)
    return fallback
  }
}

/** Internal KPIs, computed from the app's own live records (the same code /people-system uses). */
async function internalValues(nowMs: number, todayISO: string, feedsFresh: { fresh: number; total: number; unhealthy: number }, queueCounts: Record<string, number>): Promise<Map<string, InternalValue>> {
  const out = new Map<string, InternalValue>()
  const asOf = new Date(nowMs).toISOString()
  const put = (key: string, value: number | null, previous: number | null, refs: string[], note?: string) => out.set(key, { key, value, previous, asOf, refs, note })
  const prevISO = new Date(nowMs - PERIOD_DAYS * DAY_MS).toISOString().slice(0, 10)
  const since30 = new Date(nowMs - 30 * DAY_MS).toISOString().slice(0, 10)
  const prev30 = new Date(nowMs - 60 * DAY_MS).toISOString().slice(0, 10)

  await safe("people KPIs", async () => {
    const live = await loadLivePeople()
    const now = computeKpis(live.data, todayISO, prevISO)
    const before = computeKpis(live.data, prevISO, new Date(nowMs - 2 * PERIOD_DAYS * DAY_MS).toISOString().slice(0, 10))
    const pick = (list: typeof now, key: string) => list.find((k) => k.key === key)
    for (const [kpi, src] of [["people.headcount", "active"], ["people.fte", "fte"], ["people.onboarding", "onboarding"], ["people.leavers_pending", "suspended"]] as const) {
      const a = pick(now, src)
      const b = pick(before, src)
      put(kpi, a ? a.numeric : null, b ? b.numeric : null, (a?.personIds ?? []).map((id) => `person:${id}`))
    }
    const conf = pick(now, "confirmations")
    if (conf) put("people.confirmation_rate", conf.numeric, pick(before, "confirmations")?.numeric ?? null, [], conf.value)
    put("people.hr_gaps", live.gaps.length, null, live.gaps.map((g) => `person:${g.personId}`), "Record gaps from the Stage 10 backfill rules.")
  }, undefined)

  await safe("internal counts", async () => {
    const [r] = await rows(sql`select
      (select count(*)::int from barbers where active and barber_pct is not null) as splits,
      (select count(*)::int from recruitment_candidates where status = 'Active') as cands,
      (select count(*)::int from job_postings where status = 'open') as jobs,
      (select count(*)::int from training_learners where status = 'Active') as learners,
      (select count(*)::int from training_learners where completed_on > ${since30}::date) as comp30,
      (select count(*)::int from training_learners where completed_on > ${prev30}::date and completed_on <= ${since30}::date) as comp30prev,
      (select count(*)::int from learning_plan_items where status <> 'Completed' and target_date < ${todayISO}::date) as overdue,
      (select count(*)::int from courses where active and created_at > ${since30}::date) as courses30,
      (select count(*)::int from hr_compliance_issues where status = 'open') as compliance,
      (select count(*)::int from governance_meetings where held_on > ${since30}::date and completed) as cadence30`)
    put("people.splits_set", Number(r.splits), null, [])
    put("people.candidates_open", Number(r.cands), null, [])
    put("people.jobs_open", Number(r.jobs), null, [])
    put("training.active_learners", Number(r.learners), null, [])
    put("training.completions_30d", Number(r.comp30), Number(r.comp30prev), [])
    put("training.overdue", Number(r.overdue), null, [])
    put("training.content_published_30d", Number(r.courses30), null, [])
    put("ops.compliance_open", Number(r.compliance), null, [])
    put("ops.cadence_attested_30d", Number(r.cadence30), null, [])
  }, undefined)

  await safe("customer signals", async () => {
    const exists = await rows(sql`select to_regclass('public.customer_signals') is not null as ok`)
    if (exists[0]?.ok !== true) return put("customer.open_signals", null, null, [], "Stage 9 customer loop table not present.")
    const [r] = await rows(sql`select count(*)::int as n from customer_signals where closed_at is null`)
    put("customer.open_signals", Number(r.n), null, [])
  }, undefined)

  put("ops.feeds_fresh", feedsFresh.total ? (feedsFresh.fresh / feedsFresh.total) * 100 : 0, null, [], `${feedsFresh.fresh} of ${feedsFresh.total} external feeds fresh.`)
  put("ops.stale_feeds", feedsFresh.unhealthy, null, [])
  put("ops.queue_backlog", (queueCounts.received ?? 0) + (queueCounts.queued ?? 0) + (queueCounts.failed ?? 0), null, [])
  put("ops.queue_dead", queueCounts["dead-letter"] ?? 0, null, [])
  return out
}

export async function loadFeedsOverview(nowMs = Date.now()): Promise<FeedsOverview> {
  const ready = await stage11SchemaReady()
  const todayISO = londonToday()
  const since = new Date(nowMs - 120 * DAY_MS).toISOString()

  const [records, runs, queueCountRows, problems, manualRows] = ready
    ? await Promise.all([
        rows(sql`select id, source, kind, metric, dimension, value, as_of, received_at from feed_records where as_of > ${since}::timestamptz and outcome = 'accepted'`),
        rows(sql`select distinct on (source) source, started_at, ok, error,
                   (select count(*)::int from (select ok from feed_runs r2 where r2.source = r.source order by started_at desc limit 5) x where x.ok = false) as recent_fail
                 from feed_runs r order by source, started_at desc`),
        rows(sql`select state, count(*)::int as n from feed_queue group by state`),
        rows(sql`select id, source, state, attempts, last_error, received_at, next_attempt_at from feed_queue where state in ('failed','dead-letter') order by received_at desc limit 50`),
        rows(sql`select id, kpi_key, value, as_of::text, review_by::text, owner_email, reason_no_api, source_note, entered_by_name, superseded_by_id from feed_manual_values order by id`),
      ])
    : [[], [], [], [], []]

  const recs: MetricRecord[] = records.map((r) => ({
    id: Number(r.id), source: String(r.source), kind: r.kind as "metric" | "event", metric: String(r.metric), dimension: String(r.dimension),
    value: Number(r.value), asOf: iso(r.as_of), receivedAt: iso(r.received_at),
  }))
  const manual: ManualValue[] = manualRows.map((m) => ({
    id: Number(m.id), kpiKey: String(m.kpi_key), value: Number(m.value), asOf: String(m.as_of), reviewBy: String(m.review_by),
    ownerEmail: String(m.owner_email), reasonNoApi: String(m.reason_no_api), sourceNote: String(m.source_note),
    enteredByName: String(m.entered_by_name), supersededById: m.superseded_by_id == null ? null : Number(m.superseded_by_id),
  }))
  const queueCounts: Record<string, number> = Object.fromEntries(queueCountRows.map((r) => [String(r.state), Number(r.n)]))
  const deadBySource = new Map<string, number>()
  for (const p of problems) if (p.state === "dead-letter" && Date.parse(iso(p.received_at)) > nowMs - DAY_MS) deadBySource.set(String(p.source), (deadBySource.get(String(p.source)) ?? 0) + 1)
  const runBySource = new Map(runs.map((r) => [String(r.source), r]))

  const feeds: FeedState[] = FEEDS.map((feed) => {
    const conn = connection(feed, hasEnv)
    const own = recs.filter((r) => r.source === feed.id)
    const lastAsOf = own.reduce<string | null>((m, r) => (!m || r.asOf > m ? r.asOf : m), null)
    const firstAt = own.reduce<string | null>((m, r) => (!m || r.receivedAt < m ? r.receivedAt : m), null)
    const run = runBySource.get(feed.id)
    const facts: FeedFacts = {
      connected: conn.connected && ready,
      lastAsOf,
      connectedSince: firstAt ?? (run ? iso(run.started_at) : null),
      recentFailures: Number(run?.recent_fail ?? 0) + (deadBySource.get(feed.id) ?? 0),
    }
    const health = feedHealth(feed, facts, nowMs)
    return {
      feed, health, facts, via: conn.via, missing: conn.missing,
      lastRun: run ? { at: iso(run.started_at), ok: run.ok == null ? null : Boolean(run.ok), error: run.error == null ? null : String(run.error) } : null,
      exception: feedException(feed, health, facts, nowMs),
    }
  })

  const external = feeds.filter((f) => f.feed.kind === "external" && f.feed.status !== "manual" && f.feed.status !== "not-viable")
  const fresh = external.filter((f) => f.health === "fresh").length
  const internal = await internalValues(nowMs, todayISO, { fresh, total: external.length, unhealthy: external.length - fresh }, queueCounts)
  const stateById = new Map(feeds.map((f) => [f.feed.id, f]))

  const keys = new Set<string>()
  for (const area of ["customer", "training", "people", "ops", "strategy"] as FeedArea[]) for (const d of kpisForArea(area)) keys.add(d.key)
  const brand = await loadBrandContext()
  const bucketOf = (r: MetricRecord) => dimensionBucket(r.source, r.dimension, brand.sites, brand.mappings)
  const branded: BrandedKpi[] = []
  const kpis = [...keys].map((key) => {
    const def = kpiByKey(key)!
    const src = feedForMetric(def.metric)
    const st = src ? stateById.get(src.id) : undefined
    const ctx = {
      nowMs, periodDays: PERIOD_DAYS, todayISO,
      health: st?.health ?? ("internal" as const),
      sourceLabel: src?.label ?? "Internal",
      staleAfterMinutes: src?.staleAfterMinutes ?? 24 * 60,
      records: recs.filter((r) => r.metric === def.metric),
      weightRecords: def.weightMetric ? recs.filter((r) => r.metric === def.weightMetric) : undefined,
      manual: manual.filter((m) => m.kpiKey === key),
      internal: internal.get(key),
    }
    const b = deriveKpiByBrand(def, ctx, bucketOf)
    branded.push(b)
    return b.total
  })
  const unmappedRecords = recs.filter((r) => bucketOf(r) === "unmapped").length

  return {
    ready, nowMs, todayISO, feeds,
    exceptions: feeds.map((f) => f.exception).filter((e): e is FeedException => !!e),
    queue: {
      counts: queueCounts,
      problems: problems.map((p) => ({
        id: Number(p.id), source: String(p.source), state: String(p.state), attempts: Number(p.attempts),
        lastError: p.last_error == null ? null : String(p.last_error), receivedAt: iso(p.received_at),
        nextAttemptAt: p.next_attempt_at == null ? null : iso(p.next_attempt_at),
      })),
    },
    kpis,
    manual,
    branded,
    unmappedRecords,
    mappingConflicts: brand.conflicts,
  }
}

export type BrandContext = { sites: SiteBrandIndex; siteList: SiteInfo[]; mappings: Map<string, BrandMapping["bucket"]>; conflicts: string[]; mappingsReady: boolean }

/** Sites plus any Stage 14 brand_mappings overrides (the table may not exist yet; then only built-in rules apply). */
export async function loadBrandContext(): Promise<BrandContext> {
  const siteRows = await safe("sites", () => rows(sql`select id, name, brand, site_type from sites order by id`), [])
  const siteList: SiteInfo[] = siteRows.map((s) => ({ id: Number(s.id), name: String(s.name), brand: s.brand == null ? null : String(s.brand), siteType: s.site_type == null ? null : String(s.site_type) }))
  const ready = await safe("brand_mappings check", async () => (await rows(sql`select to_regclass('public.brand_mappings') is not null as ok`))[0]?.ok === true, false)
  const mappingRows = ready
    ? await safe("brand_mappings", () => rows(sql`select id, subject_type, subject_key, bucket, retired_at from brand_mappings`), [])
    : []
  const { map, conflicts } = indexMappings(
    mappingRows.map((m) => ({
      id: Number(m.id), subjectType: m.subject_type as BrandMapping["subjectType"], subjectKey: String(m.subject_key),
      bucket: m.bucket as BrandMapping["bucket"], retiredAt: m.retired_at == null ? null : iso(m.retired_at),
    })),
  )
  return { sites: indexSites(siteList, map), siteList, mappings: map, conflicts, mappingsReady: ready }
}

/** Records behind one KPI, for drill-down. Only metric/dimension/value/as-of; no payloads. */
export async function recordsFor(refs: string[]): Promise<{ id: number; source: string; metric: string; dimension: string; value: number; asOf: string; receivedAt: string; connector: string; payloadRef: string }[]> {
  const ids = refs.filter((r) => r.startsWith("rec:")).map((r) => Number(r.slice(4))).filter(Number.isInteger).slice(0, 200)
  if (!ids.length || !(await stage11SchemaReady())) return []
  const res = await rows(sql`select id, source, metric, dimension, value, as_of, received_at, connector_identity, payload_ref from feed_records where id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) order by as_of desc`)
  return res.map((r) => ({
    id: Number(r.id), source: String(r.source), metric: String(r.metric), dimension: String(r.dimension), value: Number(r.value),
    asOf: iso(r.as_of), receivedAt: iso(r.received_at), connector: String(r.connector_identity), payloadRef: String(r.payload_ref),
  }))
}
