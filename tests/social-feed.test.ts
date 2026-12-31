import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { signBody } from "@/lib/feeds/intake-shared"
import { handleSocialIntake, memorySocialStore } from "@/lib/social/intake-shared"
import { parseSocialSnapshot } from "@/lib/social/feed-shared"
import { buildSocialWeek } from "@/lib/social/brands-shared"
import {
  CADENCE_SEED,
  catalogueMinimum,
  evaluateCadence,
  seededCadenceRows,
  shortfallActions,
  validateMinimum,
} from "@/lib/social/cadence-shared"
import type { RoutingDirectory } from "@/lib/routing/routing-shared"

const RAW = readFileSync(join(process.cwd(), "scripts/data/social-snapshot-2026-12-31.json"), "utf8")
const SECRET = "test-secret-not-real"
const NOW = Date.UTC(2026, 11, 31, 9, 0, 0)

function call(body: string, opts: { secret?: string; sign?: string | null; store?: ReturnType<typeof memorySocialStore> } = {}) {
  const ts = String(Math.floor(NOW / 1000))
  const store = opts.store ?? memorySocialStore()
  return {
    store,
    res: handleSocialIntake({
      rawBody: body,
      timestamp: ts,
      signature: opts.sign === undefined ? signBody(SECRET, ts, body) : opts.sign,
      contentType: "application/json",
      secret: opts.secret ?? SECRET,
      nowMs: NOW,
      store,
    }),
  }
}

test("intake rejects a request with no signature", async () => {
  const { res } = call(RAW, { sign: null })
  assert.equal((await res).status, 401)
})

test("intake rejects a request signed with the wrong secret", async () => {
  const ts = String(Math.floor(NOW / 1000))
  const { res } = call(RAW, { sign: signBody("wrong-secret", ts, RAW) })
  assert.equal((await res).status, 401)
})

test("intake fails closed when CRAWL_INTAKE_SECRET is not set", async () => {
  const store = memorySocialStore()
  const r = await handleSocialIntake({
    rawBody: RAW, timestamp: String(Math.floor(NOW / 1000)), signature: "sha256=x",
    contentType: "application/json", secret: undefined, nowMs: NOW, store,
  })
  assert.ok(r.status === 401 || r.status === 503)
  assert.equal(store.days.size, 0)
})

test("valid 31 Dec snapshot is stored as the day", async () => {
  const { res, store } = call(RAW)
  const r = await res
  assert.equal(r.status, 201)
  assert.equal(r.body.result, "stored")
  assert.equal(r.body.date, "2026-12-31")
  assert.ok(store.days.has("2026-12-31"))
  assert.equal(store.days.get("2026-12-31")!.rawBody, RAW)
})

test("a re-send for the same date is skipped, never overwritten", async () => {
  const store = memorySocialStore()
  assert.equal((await call(RAW, { store }).res).status, 201)
  const changed = RAW.replace('"followers": 540', '"followers": 999')
  const r = await call(changed, { store }).res
  assert.equal(r.status, 200)
  assert.equal(r.body.result, "duplicate")
  assert.equal(r.body.skipped, true)
  assert.equal(store.days.get("2026-12-31")!.rawBody, RAW)
  const faf = store.days.get("2026-12-31")!.rows.find((x) => x.ref === "faf.byltz")!
  assert.equal(faf.followers, 540)
})

test("malformed payloads are rejected and nothing is stored", async () => {
  const bad = [
    "not json",
    JSON.stringify({ date: "31/12/2026", accounts: [], facebook: {} }),
    JSON.stringify({ date: "2026-12-31", facebook: {} }),
    JSON.stringify({ date: "2026-12-31", accounts: [{ platform: "Instagram", username: "x", followers: "540" }], facebook: {} }),
    JSON.stringify({ date: "2026-12-31", accounts: [{ platform: "MySpace", username: "x" }], facebook: {} }),
  ]
  for (const body of bad) {
    const { res, store } = call(body)
    assert.equal((await res).status, 400, body)
    assert.equal(store.days.size, 0)
  }
})

test("31 Dec snapshot normalises the real figures", () => {
  const p = parseSocialSnapshot(RAW)
  assert.ok(p.ok)
  if (!p.ok) return
  const by = (kind: string, ref: string) => p.rows.find((r) => r.kind === kind && r.ref === ref)
  assert.equal(by("instagram", "lessthanzerobarbers")?.followers, 4772)
  assert.equal(by("instagram", "lessthanzerobarbers")?.following, 4829)
  assert.equal(by("instagram", "lessthanzerobarbers")?.postCountTotal, 336)
  assert.equal(by("instagram", "theltzgroup")?.followers, 42)
  assert.equal(by("instagram", "ltz_training_academy_")?.postCountTotal, 77)
  const faf = by("instagram", "faf.byltz")!
  assert.equal(faf.followers, 540)
  assert.equal(faf.following, 333)
  assert.equal(faf.postCountTotal, 24)
  assert.equal(faf.newPostCount, 0)
  assert.equal(faf.followersDelta, -1)
  const fb = p.rows.filter((r) => r.kind === "facebook")
  assert.equal(fb.length, 4)
  assert.ok(fb.some((r) => r.posts.some((x) => x.id === "1835308721929768")))
  assert.ok(fb.some((r) => r.posts.some((x) => x.id === "1140609882309782")))
})

test("brand view: F.AF Cavendish shows its Instagram and no Facebook page in this snapshot", () => {
  const p = parseSocialSnapshot(RAW)
  assert.ok(p.ok)
  if (!p.ok) return
  const week = buildSocialWeek([{ date: p.date, rows: p.rows }], "2027-01-02")
  const faf = week.brands.find((b) => b.brand === "faf")!
  assert.equal(faf.cells.instagram.state, "tracked")
  assert.equal(faf.cells.instagram.followers, 540)
  assert.equal(faf.cells.instagram.postCountTotal, 24)
  assert.equal(faf.cells.instagram.newOnLatestDay, 0)
  assert.equal(faf.cells.instagram.accounts[0].ref, "faf.byltz")
  assert.equal(faf.cells.facebook.state, "no-page")
  assert.equal(faf.cells.google.state, "not-by-design")
  assert.match(faf.chain.note ?? "", /Excluded from the Google loop/)
  assert.equal(faf.chain.google, null)
})

test("brand view: shared Instagram account, Woodseats no Instagram, legacy Sheffield page kept separate", () => {
  const p = parseSocialSnapshot(RAW)
  assert.ok(p.ok)
  if (!p.ok) return
  const week = buildSocialWeek([{ date: p.date, rows: p.rows }], "2027-01-02")
  const ches = week.brands.find((b) => b.brand === "chesterfield")!
  assert.equal(ches.cells.instagram.accounts[0].ref, "lessthanzerobarbers")
  assert.ok(ches.cells.instagram.accounts[0].shared)
  const wood = week.brands.find((b) => b.brand === "woodseats")!
  assert.equal(wood.cells.instagram.state, "not-by-design")
  assert.equal(wood.cells.facebook.followers, 1653)
  assert.equal(week.legacy.length, 1)
  assert.equal(week.legacy[0].followers, 162)
  assert.equal(week.unmapped.length, 0)
  const academy = week.brands.find((b) => b.brand === "academy")!
  assert.equal(academy.chain.lastGooglePostUtc, "2026-12-27T20:02:00Z")
  assert.equal(academy.chain.gaps.length, 0)
  assert.equal(ches.reviews?.rating, 5)
  assert.equal(ches.reviews?.reviewCount, 123)
  assert.equal(wood.reviews?.rating ?? null, null)
})

test("cadence rows: no Woodseats Instagram, no F.AF Google, minimums only from existing in-app KPIs", () => {
  assert.ok(!CADENCE_SEED.some((r) => r.brand === "woodseats" && r.contentType.startsWith("ig_")))
  assert.ok(!CADENCE_SEED.some((r) => r.brand === "faf" && r.contentType === "google_post"))
  for (const row of seededCadenceRows()) {
    if (row.seededFrom === null) assert.equal(row.weeklyMinimum, null)
    else assert.equal(row.weeklyMinimum, catalogueMinimum(row.seededFrom))
  }
  assert.ok(seededCadenceRows().some((r) => r.weeklyMinimum !== null))
})

test("cadence minimum input validation", () => {
  assert.deepEqual(validateMinimum(""), { ok: true, value: null })
  assert.deepEqual(validateMinimum("21"), { ok: true, value: 21 })
  assert.equal(validateMinimum("-1").ok, false)
  assert.equal(validateMinimum("2.5").ok, false)
})

const DIR: RoutingDirectory = {
  ceo: { userId: "ceo", name: "Martin", email: "m@x" },
  coo: { userId: "coo", name: "Cosmin", email: "c@x" },
  hr: null,
  training: null,
  marketing: { userId: "mario", name: "Mario", email: "mario@x" },
  siteManagers: {},
  siteNames: {},
} as unknown as RoutingDirectory

test("weekly close: shortfalls only where a minimum is set, routed to Mario, dated to the next close", () => {
  const p = parseSocialSnapshot(RAW)
  assert.ok(p.ok)
  if (!p.ok) return
  const prev = { date: "2026-12-26", rows: p.rows }
  const week = buildSocialWeek([prev, { date: p.date, rows: p.rows }, { date: "2027-01-03", rows: p.rows }], "2027-01-02")
  const lines = evaluateCadence(seededCadenceRows(), week)
  const blank = lines.filter((l) => l.row.weeklyMinimum === null)
  assert.ok(blank.every((l) => l.state === "no-minimum"))
  const items = shortfallActions(lines, "2027-01-02", DIR, "2027-01-02")
  const short = lines.filter((l) => l.state === "short")
  assert.equal(items.length, short.length)
  for (const it of items) {
    assert.ok(JSON.stringify(it).includes("mario"))
    assert.ok(!JSON.stringify(it).includes('"ceo"'))
    assert.equal((it as { dueDate?: string }).dueDate, "2027-01-09")
  }
})

test("weekly close: an uncovered week raises nothing", () => {
  const p = parseSocialSnapshot(RAW)
  assert.ok(p.ok)
  if (!p.ok) return
  const week = buildSocialWeek([{ date: p.date, rows: p.rows }], "2027-01-02")
  const lines = evaluateCadence(seededCadenceRows(), week)
  assert.equal(shortfallActions(lines, "2027-01-02", DIR, "2027-01-02").length, 0)
})
