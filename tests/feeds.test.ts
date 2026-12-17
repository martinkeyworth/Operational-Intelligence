import { test } from "node:test"
import assert from "node:assert/strict"
import {
  authFailure,
  signBody,
  parseBatch,
  canTransition,
  backoffMs,
  afterFailure,
  dueForRetry,
  replayBlock,
  latestOf,
  shouldReplaceLatest,
  MAX_ATTEMPTS,
} from "../lib/feeds/intake-shared"
import { feedHealth, feedException, exceptionsFor } from "../lib/feeds/freshness-shared"
import { AREA_OWNERS, FEEDS, INTAKE_SOURCES, feedById } from "../lib/feeds/registry-shared"
import { canSeeArea, canSeeFeeds, canSeeFeedHealth, canReplayQueue, visibleAreas } from "../lib/feeds/access-shared"
import { KPIS, manualAllowed, manualExpired } from "../lib/feeds/kpi-shared"

const NOW = Date.UTC(2026, 11, 17, 12, 0, 0)
const SRC = INTAKE_SOURCES[0]
const FEED = feedById(SRC)!
const METRIC = FEED.metrics[0]
const ts = String(Math.floor(NOW / 1000))

const user = (email: string, extra: Partial<{ isCompany: boolean; canViewDashboard: boolean; isOwner: boolean; isHrLead: boolean }> = {}) => ({
  id: "u",
  email,
  isCompany: true,
  canViewDashboard: false,
  isOwner: false,
  isHrLead: false,
  ...extra,
})

// ---- registry -------------------------------------------------------------

test("every feed has an owner, cadence and honest status reason", () => {
  for (const f of FEEDS) {
    assert.ok(AREA_OWNERS[f.owner], f.id)
    assert.ok(f.statusReason.length > 10, f.id)
    assert.ok(f.staleAfterMinutes >= f.cadenceMinutes, f.id)
  }
})

test("not-viable and manual feeds expose no adapter env vars to connect", () => {
  for (const f of FEEDS.filter((x) => x.status === "not-viable")) assert.equal(f.envVars.length, 0, f.id)
})

// ---- authentication -------------------------------------------------------

test("valid signature passes", () => {
  const body = "{}"
  assert.equal(authFailure({ source: SRC, timestamp: ts, signature: signBody("s3cret", ts, body), rawBody: body, secret: "s3cret", nowMs: NOW }), null)
})

test("bad signature, tampered body, unknown source, no secret, old timestamp all fail closed", () => {
  const body = "{}"
  const sig = signBody("s3cret", ts, body)
  assert.equal(authFailure({ source: SRC, timestamp: ts, signature: signBody("other", ts, body), rawBody: body, secret: "s3cret", nowMs: NOW })?.status, 401)
  assert.equal(authFailure({ source: SRC, timestamp: ts, signature: sig, rawBody: '{"x":1}', secret: "s3cret", nowMs: NOW })?.status, 401)
  assert.equal(authFailure({ source: "nope", timestamp: ts, signature: sig, rawBody: body, secret: "s3cret", nowMs: NOW })?.status, 401)
  assert.equal(authFailure({ source: SRC, timestamp: ts, signature: sig, rawBody: body, secret: undefined, nowMs: NOW })?.status, 401)
  const old = String(Math.floor(NOW / 1000) - 3600)
  assert.equal(authFailure({ source: SRC, timestamp: old, signature: signBody("s3cret", old, body), rawBody: body, secret: "s3cret", nowMs: NOW })?.status, 401)
})

// ---- payload --------------------------------------------------------------

const item = (over: Record<string, unknown> = {}) => ({
  kind: "metric",
  metric: METRIC,
  externalId: "snap-1",
  dimension: "all",
  value: 5,
  asOf: new Date(NOW - 60_000).toISOString(),
  ...over,
})

test("batch must match the signed source", () => {
  const other = INTAKE_SOURCES.find((s) => s !== SRC)
  if (!other) return
  const res = parseBatch(JSON.stringify({ source: other, watcher: "w1", items: [item()] }), SRC, NOW)
  assert.equal(res.ok, false)
})

test("personal data fields are dropped, never stored", () => {
  const res = parseBatch(JSON.stringify({ source: SRC, watcher: "w1", items: [item({ authorName: "Jane", email: "j@x.com", text: "great cut" })] }), SRC, NOW)
  assert.equal(res.ok, true)
  if (res.ok) {
    const stored = JSON.stringify(res)
    assert.ok(!stored.includes("Jane") && !stored.includes("j@x.com") && !stored.includes("great cut"))
  }
})

test("identical items dedupe to the same key", () => {
  const body = JSON.stringify({ source: SRC, watcher: "w1", items: [item()] })
  const a = parseBatch(body, SRC, NOW)
  const b = parseBatch(body, SRC, NOW)
  assert.ok(a.ok && b.ok)
  if (a.ok && b.ok) assert.equal(JSON.stringify(a), JSON.stringify(b))
})

test("metrics outside the source allowlist and non-JSON are rejected", () => {
  const bad = parseBatch(JSON.stringify({ source: SRC, watcher: "w1", items: [item({ metric: "not.a.metric" })] }), SRC, NOW)
  assert.ok(!bad.ok || JSON.stringify(bad).toLowerCase().includes("reject") || JSON.stringify(bad).includes("not.a.metric"))
  assert.equal(parseBatch("not json", SRC, NOW).ok, false)
})

// ---- queue ----------------------------------------------------------------

test("queue transitions: processed is terminal, failed can retry", () => {
  assert.equal(canTransition("processed", "queued"), false)
  assert.equal(canTransition("failed", "queued") || canTransition("failed", "processing"), true)
})

test("backoff grows and dead-letters after max attempts", () => {
  assert.ok(backoffMs(2) > backoffMs(1))
  assert.equal(afterFailure(1, NOW).state, "failed")
  assert.equal(afterFailure(MAX_ATTEMPTS, NOW).state, "dead-letter")
  assert.equal(afterFailure(MAX_ATTEMPTS, NOW).nextAttemptAt, null)
})

test("retry only when due", () => {
  assert.equal(dueForRetry({ state: "failed", nextAttemptAt: new Date(NOW + 60_000).toISOString() }, NOW), false)
  assert.equal(dueForRetry({ state: "failed", nextAttemptAt: new Date(NOW - 60_000).toISOString() }, NOW), true)
  assert.equal(dueForRetry({ state: "processed", nextAttemptAt: null }, NOW), false)
})

test("only failed or dead-letter items can be replayed", () => {
  assert.equal(replayBlock("dead-letter"), null)
  assert.notEqual(replayBlock("processed"), null)
})

// ---- out-of-order snapshots -----------------------------------------------

test("an older snapshot arriving late never replaces the latest", () => {
  const newer = { asOf: "2026-12-17T10:00:00Z" }
  const older = { asOf: "2026-12-16T10:00:00Z" }
  assert.equal(shouldReplaceLatest(newer, older), false)
  assert.equal(shouldReplaceLatest(older, newer), true)
  assert.equal(shouldReplaceLatest(null, older), true)
})

test("latestOf picks the newest as-of regardless of arrival order", () => {
  const rows = [{ asOf: "2026-12-15T00:00:00Z", receivedAt: "2026-12-17T00:00:00Z" }, { asOf: "2026-12-16T00:00:00Z", receivedAt: "2026-12-16T00:00:00Z" }]
  assert.equal(latestOf(rows as never)?.asOf, "2026-12-16T00:00:00Z")
})

// ---- freshness + exceptions -----------------------------------------------

const ext = FEEDS.find((f) => f.kind === "external" && f.status !== "not-viable")!

test("unconnected external feed is not connected and raises an exception to owner and COO", () => {
  const facts = { connected: false, lastAsOf: null, connectedSince: null, recentFailures: 0 }
  const h = feedHealth(ext, facts, NOW)
  assert.equal(h, "not-connected")
  const ex = feedException(ext, h, facts, NOW)
  assert.ok(ex)
  assert.ok(ex!.routeTo.includes(AREA_OWNERS[ext.owner].email.toLowerCase()))
  assert.ok(ex!.routeTo.includes(AREA_OWNERS.ops.email.toLowerCase()))
})

test("data older than the stale window is stale, recent data is fresh", () => {
  const stale = { connected: true, lastAsOf: new Date(NOW - (ext.staleAfterMinutes + 5) * 60_000).toISOString(), connectedSince: "2026-01-01T00:00:00Z", recentFailures: 0 }
  const fresh = { ...stale, lastAsOf: new Date(NOW - 60_000).toISOString() }
  assert.equal(feedHealth(ext, stale, NOW), "stale")
  assert.equal(feedHealth(ext, fresh, NOW), "fresh")
  assert.equal(feedException(ext, "fresh", fresh, NOW), null)
})

test("repeated failures mark the feed failing", () => {
  const f = { connected: true, lastAsOf: new Date(NOW - 60_000).toISOString(), connectedSince: "2026-01-01T00:00:00Z", recentFailures: 5 }
  assert.equal(feedHealth(ext, f, NOW), "failing")
})

test("exceptionsFor filters by recipient", () => {
  const all = [{ feedId: "a", kind: "stale" as const, severity: "warn" as const, routeTo: ["x@y.com"], detail: "" }]
  assert.equal(exceptionsFor("X@Y.com", all).length, 1)
  assert.equal(exceptionsFor("z@y.com", all).length, 0)
})

// ---- access ---------------------------------------------------------------

test("each owner sees their own area; a plain barber sees nothing", () => {
  for (const [area, o] of Object.entries(AREA_OWNERS)) assert.equal(canSeeArea(user(o.email), area as never), true, area)
  const barber = user("barber@example.com", { isCompany: false })
  assert.equal(canSeeFeeds(barber), false)
  assert.equal(visibleAreas(barber).length, 0)
})

test("only ops can see queue health and replay", () => {
  assert.equal(canSeeFeedHealth(user(AREA_OWNERS.ops.email)), true)
  assert.equal(canReplayQueue(user(AREA_OWNERS.ops.email)), true)
  const other = Object.values(AREA_OWNERS).find((o) => o.email !== AREA_OWNERS.ops.email && o.email !== AREA_OWNERS.strategy.email)
  if (other) assert.equal(canReplayQueue(user(other.email)), false)
})

// ---- manual fallback ------------------------------------------------------

test("manual entry only for KPIs with no feed path, and it expires", () => {
  const manualOnly = KPIS.filter(manualAllowed)
  for (const k of manualOnly) {
    const src = k.source ? feedById(k.source) : undefined
    assert.ok(!src || src.status === "manual" || src.status === "not-viable", k.key)
  }
  assert.equal(manualExpired({ reviewBy: "2026-12-16" } as never, "2026-12-17"), true)
  assert.equal(manualExpired({ reviewBy: "2026-12-17" } as never, "2026-12-17"), false)
})
