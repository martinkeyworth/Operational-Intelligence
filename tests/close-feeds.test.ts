import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { signBody } from "../lib/feeds/intake-shared"
import {
  academyThroughputLine,
  handleCloseFeedIntake,
  marketingSocialLine,
  memoryCloseFeedStore,
  parseCloseFeedPayload,
  socialWeekHasSnapshots,
  trainingKpiLine,
  type SocialCountLine,
} from "../lib/close-feeds-shared"
import { evaluateGeneration, type CloseItem } from "../lib/board-close-shared"

const WEEK = "2027-01-02"
const SECRET = "test-secret"
const NOW = Date.parse("2027-01-03T09:00:00Z")
const TS = String(Math.floor(NOW / 1000))

function post(body: unknown, opts: { secret?: string; ts?: string; sig?: string; ct?: string | null } = {}) {
  const rawBody = typeof body === "string" ? body : JSON.stringify(body)
  const ts = opts.ts ?? TS
  return {
    rawBody,
    timestamp: ts,
    signature: opts.sig ?? signBody(opts.secret ?? SECRET, ts, rawBody),
    contentType: opts.ct === undefined ? "application/json" : opts.ct,
    secret: SECRET,
    nowMs: NOW,
  }
}

const zeroBody = { weekEnding: WEEK, academyVleApprentices: 0, trainingLearners: 0 }

test("0/0 is a valid, complete payload", () => {
  const r = parseCloseFeedPayload(JSON.stringify(zeroBody))
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal(r.payload.academyVleApprentices, 0)
    assert.equal(r.payload.trainingLearners, 0)
  }
})

test("payload validation rejects bad weekEnding and non-count values", () => {
  const bad = [
    { ...zeroBody, weekEnding: "02/01/2027" },
    { ...zeroBody, weekEnding: "2027-02-30" },
    { ...zeroBody, weekEnding: "2027-01-01" }, // Friday
    { ...zeroBody, academyVleApprentices: -1 },
    { ...zeroBody, academyVleApprentices: 1.5 },
    { ...zeroBody, trainingLearners: "3" },
    { ...zeroBody, trainingLearners: null },
    { weekEnding: WEEK, academyVleApprentices: 2 },
  ]
  for (const b of bad) assert.equal(parseCloseFeedPayload(JSON.stringify(b)).ok, false, JSON.stringify(b))
  assert.equal(parseCloseFeedPayload("not json").ok, false)
  assert.equal(parseCloseFeedPayload("[1]").ok, false)
})

test("intake: bad signature, stale timestamp, unset secret and wrong content type are refused", async () => {
  const store = memoryCloseFeedStore()
  assert.equal((await handleCloseFeedIntake({ ...post(zeroBody, { secret: "wrong" }), store })).status, 401)
  const stale = String(Math.floor(NOW / 1000) - 3600)
  assert.equal((await handleCloseFeedIntake({ ...post(zeroBody, { ts: stale }), store })).status, 401)
  assert.equal((await handleCloseFeedIntake({ ...post(zeroBody), secret: undefined, store })).status, 503)
  assert.equal((await handleCloseFeedIntake({ ...post(zeroBody, { ct: "text/plain" }), store })).status, 415)
  assert.equal(store.weeks.size, 0)
})

test("intake: signed invalid body is 400 and stores nothing", async () => {
  const store = memoryCloseFeedStore()
  const r = await handleCloseFeedIntake({ ...post({ ...zeroBody, trainingLearners: -2 }), store })
  assert.equal(r.status, 400)
  assert.equal(store.weeks.size, 0)
})

test("intake: blocked store (preview / migration not applied) is 503", async () => {
  const store = memoryCloseFeedStore({ block: "locked" })
  assert.equal((await handleCloseFeedIntake({ ...post(zeroBody), store })).status, 503)
})

test("intake stores 0/0 as received values, not blanks", async () => {
  const store = memoryCloseFeedStore()
  const r = await handleCloseFeedIntake({ ...post(zeroBody), store })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body.filled, ["academyVleApprentices", "trainingLearners"])
  assert.deepEqual(store.valuesFor(WEEK), { academyVleApprentices: 0, trainingLearners: 0 })
})

test("manual entry wins: intake never overwrites a completed manual field", async () => {
  const store = memoryCloseFeedStore({ manual: { [WEEK]: { academyVleApprentices: true } } })
  const r = await handleCloseFeedIntake({
    ...post({ weekEnding: WEEK, academyVleApprentices: 9, trainingLearners: 4 }),
    store,
  })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body.keptManual, ["academyVleApprentices"])
  assert.deepEqual(r.body.filled, ["trainingLearners"])
  assert.deepEqual(store.valuesFor(WEEK), { academyVleApprentices: null, trainingLearners: 4 })
})

test("academy line: received 0 is complete; absent is missing; manual confirmation wins", () => {
  const zero = academyThroughputLine({ manualEntered: false, manualConfirmed: false, vleApprentices: 0 })
  assert.equal(zero.submitted, true)
  assert.match(zero.detail, /^0 LTZ apprentices on the VLE/)
  const absent = academyThroughputLine({ manualEntered: false, manualConfirmed: false, vleApprentices: null })
  assert.equal(absent.submitted, false)
  const manual = academyThroughputLine({ manualEntered: true, manualConfirmed: true, vleApprentices: 5 })
  assert.equal(manual.source, "manual")
  assert.equal(manual.detail, "Confirmed")
})

test("training KPI line: received 0 learners is complete; absent stays incomplete", () => {
  const zero = trainingKpiLine({ enteredCount: 0, total: 3, learners: 0 })
  assert.equal(zero.submitted, true)
  assert.match(zero.detail, /^0 learners in the LTZ Google Classrooms/)
  assert.equal(trainingKpiLine({ enteredCount: 1, total: 3, learners: null }).submitted, false)
  assert.equal(trainingKpiLine({ enteredCount: 3, total: 3, learners: 7 }).source, "manual")
})

const socialLines: SocialCountLine[] = [
  { brandLabel: "Chesterfield", typeLabel: "Instagram grid post", actual: 18, minimum: 21 },
  { brandLabel: "LTZ Academy", typeLabel: "Instagram grid post", actual: 0, minimum: 7 },
  { brandLabel: "Group", typeLabel: "Facebook post", actual: 3, minimum: null },
]

test("marketing line: snapshots for the week complete it with counts, even below target", () => {
  const l = marketingSocialLine({ confirmed: false, sitesEntered: 0, sitesTotal: 3, social: { hasSnapshots: true, lines: socialLines } })
  assert.equal(l.submitted, true)
  assert.match(l.detail, /Chesterfield Instagram grid post 18\/21/)
  assert.match(l.detail, /LTZ Academy Instagram grid post 0\/7/)
  assert.match(l.detail, /2 below target/)
})

test("marketing line: missing only when there are no snapshots for the week", () => {
  const none = marketingSocialLine({ confirmed: false, sitesEntered: 1, sitesTotal: 3, social: { hasSnapshots: false, lines: [] } })
  assert.equal(none.submitted, false)
  assert.equal(none.detail, "1/3 sites entered")
  const unread = marketingSocialLine({ confirmed: false, sitesEntered: 3, sitesTotal: 3, social: null })
  assert.equal(unread.submitted, false)
  assert.equal(unread.awaitingConfirmation, true)
})

test("snapshot window is Sun..Sat plus the Sunday after", () => {
  assert.equal(socialWeekHasSnapshots(["2026-12-27"], WEEK), true)
  assert.equal(socialWeekHasSnapshots(["2027-01-03"], WEEK), true)
  assert.equal(socialWeekHasSnapshots(["2026-12-26", "2027-01-04"], WEEK), false)
  assert.equal(socialWeekHasSnapshots([], WEEK), false)
})

test("a week with 0/0 feeds + social snapshots shows all three close lines complete", async () => {
  const store = memoryCloseFeedStore()
  await handleCloseFeedIntake({ ...post(zeroBody), store })
  const feeds = store.valuesFor(WEEK)

  const academy = academyThroughputLine({ manualEntered: false, manualConfirmed: false, vleApprentices: feeds.academyVleApprentices })
  const training = trainingKpiLine({ enteredCount: 0, total: 3, learners: feeds.trainingLearners })
  const marketing = marketingSocialLine({ confirmed: false, sitesEntered: 0, sitesTotal: 3, social: { hasSnapshots: true, lines: socialLines } })
  assert.deepEqual([academy.submitted, training.submitted, marketing.submitted], [true, true, true])

  const all: (CloseItem & { submitted: boolean })[] = [
    { key: "training-4", category: "Training", label: "LTZ Academy — training throughput", ownerRole: "Training Lead", submitted: academy.submitted },
    { key: "kpi-Training", category: "KPI", label: "Training — weekly KPIs", ownerRole: "Training Lead", submitted: training.submitted },
    { key: "kpi-Marketing", category: "KPI", label: "Marketing — social & reviews", ownerRole: "Social Media (Mario)", submitted: marketing.submitted },
  ]
  const outstanding = all.filter((i) => !i.submitted)
  assert.equal(outstanding.length, 0)
  assert.equal(evaluateGeneration(outstanding, null).canGenerate, true)
})

test("submission tracker uses the shared resolvers (close page + board report read it)", () => {
  const src = readFileSync(new URL("../lib/submissions.ts", import.meta.url), "utf8")
  for (const fn of ["academyThroughputLine(", "trainingKpiLine(", "marketingSocialLine(", "loadCloseFeeds("])
    assert.ok(src.includes(fn), fn)
  assert.ok(!src.includes('"No learners/apprentices entered"'))
})
