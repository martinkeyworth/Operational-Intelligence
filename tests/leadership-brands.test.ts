import { test } from "node:test"
import assert from "node:assert/strict"
import {
  BUCKETS,
  dimensionBucket,
  indexSites,
  indexMappings,
  mappingKey,
  parseBrandFilter,
  reconciles,
  totalsBy,
  inFilter,
  brandSum,
  type BrandBucket,
} from "../lib/brands/brand-shared"
import {
  INPUTS,
  auditRollup,
  statusFor,
  statusForBrand,
  completenessOf,
  exceptionsByOwner,
  kpiCodeCounted,
  SUPERSEDED_KPI_CODES,
  parseWeek,
  previousWeek,
} from "../lib/leadership/rollup-shared"
import {
  youtube,
  youtubeChannels,
  youtubeChannelEnv,
  parseYoutubeChannels,
  parseYoutubeUploads,
  parseYoutubeVideos,
  parseYoutubeWatchMinutes,
  youtubeItems,
} from "../lib/feeds/adapters-shared"
import { authFailure, signBody, dedupeKey, shouldReplaceLatest } from "../lib/feeds/intake-shared"
import { FEEDS, INTAKE_SOURCES, feedById } from "../lib/feeds/registry-shared"
import { KPIS, kpiBrandRule, manualAllowed, manualExpired } from "../lib/feeds/kpi-shared"
import { canSeeFeeds } from "../lib/feeds/access-shared"

const NOW = Date.UTC(2026, 11, 17, 12, 0, 0)
const ts = String(Math.floor(NOW / 1000))

// ---- 1) input roll-up completeness -----------------------------------------

test("every input is registered exactly once with owner, source, section and drill-down", () => {
  const ids = INPUTS.map((i) => i.id)
  assert.equal(new Set(ids).size, ids.length, "duplicate input ids")
  for (const i of INPUTS) {
    assert.ok(i.owner.email.includes("@"), `${i.id} owner`)
    assert.ok(i.sources.length > 0, `${i.id} provenance`)
    assert.ok(i.drillHref.startsWith("/"), `${i.id} drill-down`)
  }
})

test("brief inputs are all covered by the roll-up registry", () => {
  const text = INPUTS.map((i) => `${i.id} ${i.label}`.toLowerCase()).join(" | ")
  for (const word of ["takings", "subletting", "training", "payslip", "split", "raid", "feed", "automation", "1-2-1", "holiday", "sickness"]) {
    assert.ok(text.includes(word), `no roll-up input mentions "${word}"`)
  }
})

test("auditRollup passes when each input has exactly one status, and flags missing/duplicates", () => {
  const ok = INPUTS.map((d) => statusFor(d.id, [{ bucket: "ltz", expected: 1, entered: 1 }], { asOf: new Date(NOW).toISOString() }))
  assert.deepEqual(auditRollup(INPUTS, ok), [])
  const missing = auditRollup(INPUTS, ok.slice(1))
  assert.ok(missing.some((i) => i.input === INPUTS[0].id && i.problem === "missing"))
  const dup = auditRollup(INPUTS, [...ok, ok[0]])
  assert.ok(dup.some((i) => i.input === INPUTS[0].id && i.problem === "duplicated"))
})

test("completeness states are honest", () => {
  assert.equal(completenessOf({ expected: 0, entered: 0 }), "none-expected")
  assert.equal(completenessOf({ expected: 4, entered: 4 }), "complete")
  assert.equal(completenessOf({ expected: 4, entered: 1 }), "partial")
  assert.equal(completenessOf({ expected: 4, entered: 0 }), "missing")
  assert.equal(completenessOf({ expected: 4, entered: 4, stale: true }), "stale")
  assert.equal(completenessOf({ expected: 1, entered: 0, connected: false }), "not-connected")
})

test("exceptions are grouped by owner and exclude complete inputs", () => {
  const a = statusFor(INPUTS[0].id, [{ bucket: "ltz", expected: 3, entered: 1 }], { asOf: null })
  const b = statusFor(INPUTS[1].id, [{ bucket: "ltz", expected: 2, entered: 2 }], { asOf: null })
  const groups = exceptionsByOwner([a, b])
  const ids = groups.flatMap((g) => g.inputs.map((x) => x.def.id))
  assert.ok(ids.includes(INPUTS[0].id))
  assert.ok(!ids.includes(INPUTS[1].id))
})

test("superseded manual KPI codes are never counted twice", () => {
  for (const code of Object.keys(SUPERSEDED_KPI_CODES)) assert.equal(kpiCodeCounted(code, new Set()).counted, false)
})

test("week parsing and previous week", () => {
  const w = parseWeek(undefined, "2026-12-17")
  assert.match(w, /^\d{4}-\d{2}-\d{2}$/)
  const p = previousWeek(w)
  assert.equal((Date.parse(w) - Date.parse(p)) / 86_400_000, 7)
})

// ---- 2) brand mapping + reconciliation --------------------------------------

const SITES = indexSites([
  { id: 1, name: "Soresby Street", brand: "Less Than Zero", siteType: "shop" },
  { id: 2, name: "F.AF Cavendish", brand: "F.AF", siteType: "shop" },
  { id: 3, name: "Woodseats", brand: "LTZ Woodseats", siteType: "shop" },
  { id: 4, name: "LTZ Training Academy", brand: "Less Than Zero", siteType: "academy" },
])

test("every site maps to exactly one brand bucket", () => {
  for (const [, b] of SITES.byId) assert.ok(BUCKETS.includes(b))
  assert.equal(SITES.byId.get(2), "faf")
  assert.notEqual(SITES.byId.get(2), SITES.byId.get(1))
})

test("feed dimensions resolve to one brand; unknown goes to unmapped, never LTZ", () => {
  assert.equal(dimensionBucket("youtube", "channel:faf", SITES), "faf")
  assert.equal(dimensionBucket("youtube", "channel:group", SITES), "group")
  assert.equal(dimensionBucket("youtube", "channel:nonsense", SITES), "unmapped")
  assert.equal(dimensionBucket("wix", "all", SITES), "unmapped")
  assert.equal(dimensionBucket("google_business", "site:unknown-site", SITES), "unmapped")
})

test("explicit account mapping wins and conflicting mappings are reported", () => {
  const { map } = indexMappings([{ subjectType: "feed-account", subjectKey: "instagram|acct:1", bucket: "training" } as never])
  assert.equal(map.get(mappingKey("feed-account", "instagram|acct:1")), "training")
  assert.equal(dimensionBucket("instagram", "acct:1", SITES, map), "training")
  const { conflicts } = indexMappings([
    { subjectType: "site", subjectKey: "9", bucket: "ltz" } as never,
    { subjectType: "site", subjectKey: "9", bucket: "faf" } as never,
  ])
  assert.equal(conflicts.length, 1)
})

test("brand totals + group + unmapped reconcile to the total with no double count", () => {
  const items: BrandBucket[] = ["ltz", "ltz", "faf", "training", "hr", "group", "unmapped"]
  const t = totalsBy(items, (b) => b, () => 10)
  assert.equal(t.total, 70)
  assert.ok(reconciles(t))
  assert.equal(brandSum(t.totals), 50)
  assert.equal(t.totals.group, 10)
})

test("brand filter parsing and membership", () => {
  assert.equal(parseBrandFilter("faf"), "faf")
  assert.equal(parseBrandFilter("bogus"), "all")
  assert.equal(parseBrandFilter(undefined), "all")
  assert.ok(inFilter("ltz", "all"))
  assert.ok(!inFilter("ltz", "faf"))
})

test("status filtered to one brand keeps the input once", () => {
  const s = statusFor(INPUTS[0].id, [
    { bucket: "ltz", expected: 2, entered: 2 },
    { bucket: "faf", expected: 1, entered: 0 },
  ], { asOf: null })
  assert.equal(s.expected, 3)
  const f = statusForBrand(s, "faf")
  assert.equal(f.id, s.id)
  assert.equal(f.completeness, "missing")
  assert.equal(statusForBrand(s, "ltz").completeness, "complete")
})

test("every KPI carries a brand rule; customer KPIs split by dimension, people=HR, training=Training", () => {
  for (const k of KPIS) {
    const r = kpiBrandRule(k)
    if (k.key.startsWith("linkedin.")) {
      assert.deepEqual(r, { mode: "fixed", bucket: "group" }, "LinkedIn is one shared company account → explicit group")
      continue
    }
    if (k.area === "customer") assert.equal(r.mode, "by-dimension")
    if (k.area === "people") assert.deepEqual(r, { mode: "fixed", bucket: "hr" })
    if (k.area === "training") assert.deepEqual(r, { mode: "fixed", bucket: "training" })
  }
})

// ---- 3) YouTube adapter + intake --------------------------------------------

test("YouTube is a registered source owned by Mario, intake-capable", () => {
  const yt = feedById("youtube" as never)
  assert.ok(yt, "youtube source missing")
  assert.ok(FEEDS.some((f) => f.id === "youtube"))
  assert.ok(INTAKE_SOURCES.includes("youtube" as never))
  assert.ok(KPIS.some((k) => k.key.startsWith("youtube.")))
})

test("YouTube adapter is not connected with no credentials and fetches nothing", async () => {
  let calls = 0
  const r = await youtube.run(() => undefined, async () => { calls++; return { ok: true, status: 200, json: async () => ({}) } }, NOW)
  assert.equal(r.status, "not-connected")
  assert.equal(calls, 0)
})

test("YouTube channel IDs per brand come from env; invalid IDs are ignored", () => {
  const env = (n: string) => ({ [youtubeChannelEnv("ltz")]: "UC" + "a".repeat(22), [youtubeChannelEnv("faf")]: "not-a-channel" } as Record<string, string>)[n]
  assert.deepEqual(youtubeChannels(env), [{ brand: "ltz", channelId: "UC" + "a".repeat(22) }])
})

test("YouTube fixture payloads parse into brand-dimensioned items; hidden subscribers are missing, not zero", () => {
  const [stats] = parseYoutubeChannels({
    items: [{ id: "UCx", statistics: { hiddenSubscriberCount: true, viewCount: "1200", videoCount: "14" }, contentDetails: { relatedPlaylists: { uploads: "UUx" } } }],
  })
  assert.equal(stats.subscribers, null)
  assert.equal(stats.views, 1200)
  const uploads = parseYoutubeUploads({ items: [{ contentDetails: { videoId: "v1", videoPublishedAt: new Date(NOW - 86_400_000).toISOString() } }, { contentDetails: { videoId: "bad" } }] })
  assert.equal(uploads.length, 1)
  const videos = parseYoutubeVideos({ items: [{ id: "v1", statistics: { viewCount: "50", likeCount: "4", commentCount: "1" } }] })
  assert.deepEqual(videos.get("v1"), { views: 50, engagement: 5 })
  assert.equal(parseYoutubeWatchMinutes({ columnHeaders: [{ name: "day" }, { name: "estimatedMinutesWatched" }], rows: [["d1", 30], ["d2", 12]] }), 42)
  assert.equal(parseYoutubeWatchMinutes({}), null)
  const items = youtubeItems("faf", stats, uploads, videos, null, NOW)
  assert.ok(items.every((i) => i.dimension === "channel:faf"))
  assert.ok(!items.some((i) => i.metric === "youtube.subscribers"))
  assert.ok(!items.some((i) => i.metric === "youtube.watch_minutes_7d"))
  assert.ok(items.some((i) => i.metric === "youtube.video_published"))
  for (const i of items) assert.equal(dimensionBucket("youtube", i.dimension, SITES), "faf")
})

test("YouTube intake: correct scoped secret accepted, other source's secret rejected", () => {
  const body = JSON.stringify({ items: [] })
  const ytSecret = "test-only-youtube"
  const wixSecret = "test-only-wix"
  assert.equal(authFailure({ source: "youtube", timestamp: ts, signature: signBody(ytSecret, ts, body), rawBody: body, secret: ytSecret, nowMs: NOW }), null)
  // A YouTube signature presented as Wix is checked against Wix's secret and fails.
  assert.equal(authFailure({ source: "wix", timestamp: ts, signature: signBody(ytSecret, ts, body), rawBody: body, secret: wixSecret, nowMs: NOW })?.status, 401)
  // No secret configured (preview / not handed over) → intake disabled.
  assert.equal(authFailure({ source: "youtube", timestamp: ts, signature: signBody(ytSecret, ts, body), rawBody: body, secret: undefined, nowMs: NOW })?.status, 401)
})

test("YouTube intake: dedupe is idempotent and out-of-order snapshots never replace newer ones", () => {
  const item = { kind: "event", metric: "youtube.video_published", externalId: "yt:v1", version: null, dimension: "channel:ltz", value: 1, asOf: new Date(NOW).toISOString() }
  assert.deepEqual(dedupeKey("youtube" as never, item as never), dedupeKey("youtube" as never, { ...item } as never))
  assert.equal(shouldReplaceLatest({ asOf: "2026-12-17T10:00:00Z" }, { asOf: "2026-12-17T09:00:00Z" }), false)
  assert.equal(shouldReplaceLatest({ asOf: "2026-12-17T09:00:00Z" }, { asOf: "2026-12-17T10:00:00Z" }), true)
})

// ---- 4) manual fallback + access --------------------------------------------

test("manual is only allowed where no API/intake exists, and expires", () => {
  const yt = KPIS.filter((k) => k.key.startsWith("youtube."))
  for (const k of yt) assert.equal(manualAllowed(k), false, `${k.key} must never accept manual over API data`)
  assert.equal(manualExpired({ reviewBy: "2026-12-01" } as never, "2026-12-17"), true)
  assert.equal(manualExpired({ reviewBy: "2026-12-31" } as never, "2026-12-17"), false)
})

test("brand separation does not widen access: plain staff still cannot see feeds", () => {
  assert.equal(canSeeFeeds({ id: "x", email: "barber@example.com", isCompany: false, canViewDashboard: false, isOwner: false, isHrLead: false } as never), false)
})
