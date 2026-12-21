import assert from "node:assert/strict"
import { test } from "node:test"
import {
  actionsForEvent,
  boardSummary,
  deriveActions,
  stalledExceptions,
  weekCommencing,
  weeklyLoopback,
  type LoopbackCandidate,
  type StageEvent,
} from "../lib/recruitment/loopback-shared"
import { normaliseSourceUrl, parseCrawlBatch, verifyCrawlSignature, intakeToCandidates } from "../lib/recruitment/crawl-intake-shared"
import { previewSeed, PREVIEW_SEED_WEEK, SEED_RECONCILIATION } from "../lib/recruitment/loopback-seed-shared"
import { APPROVER, CRAWL_21_DEC_SHOPS, CRAWL_21_DEC_TRAINEES } from "../lib/recruitment/pipeline-shared"
import { signBody } from "../lib/feeds/intake-shared"
import { buildFactPack } from "../lib/muse/fact-pack-shared"
import { factLine, pipelineFactInputs, validatePipelineFacts } from "../lib/muse/pipeline-facts-shared"

const cand = (id: string, o: Partial<LoopbackCandidate> = {}): LoopbackCandidate => ({
  id,
  name: id,
  candidateType: "barber-chair",
  stage: "Connected",
  createdOn: "2026-12-21",
  sourceCrawl: "barbers",
  crawlRunAt: null,
  sourceRef: null,
  onboardingLoadedOn: null,
  startDate: null,
  previewSeed: false,
  ...o,
})
const ev = (id: string, candidateId: string, to: StageEvent["to"], on = "2026-12-22"): StageEvent => ({ id, candidateId, from: null, to, on })

test("week commencing is the Monday (Mon 21 Dec 2026 and Sun 27 Dec both -> 21 Dec)", () => {
  assert.equal(weekCommencing("2026-12-21"), "2026-12-21")
  assert.equal(weekCommencing("2026-12-27"), "2026-12-21")
  assert.equal(weekCommencing("2026-12-28"), "2026-12-28")
})

test("weekly counts by type/week and stage movements reconcile to the candidate list", () => {
  const candidates = [
    cand("A"),
    cand("B", { candidateType: "training-prospect", sourceCrawl: "training" }),
    cand("C", { candidateType: null }),
    cand("D", { createdOn: "2026-12-14" }),
    cand("E", { candidateType: "apprentice-placement", sourceCrawl: null, onboardingLoadedOn: "2026-12-23" }),
  ]
  const events = [ev("e1", "A", "Interested"), ev("e2", "B", "Interview"), ev("e3", "D", "Not interested"), ev("e4", "D", "Rejected", "2026-12-10")]
  const r = weeklyLoopback({ candidates, events, actions: [], weekCommencing: "2026-12-23", today: "2026-12-23" })
  assert.equal(r.weekCommencing, "2026-12-21")
  assert.equal(r.group.newCandidates.count, 4)
  assert.equal(r.group.newByType["barber-chair"].count, 1)
  assert.equal(r.group.newByType["type-not-set"].count, 1)
  const cap = r.areas.find((a) => a.area === "Capacity")!
  const ppl = r.areas.find((a) => a.area === "People")!
  const trn = r.areas.find((a) => a.area === "Training")!
  assert.deepEqual(cap.newCandidates.ids, ["A"])
  assert.deepEqual(ppl.newCandidates.ids, ["A"])
  assert.deepEqual(trn.newCandidates.ids, ["B", "E"])
  assert.equal(cap.movements.Interested.count, 1)
  assert.equal(cap.movements["Not interested"].count, 1, "D moved this week even though created last week")
  assert.equal(cap.movements.Rejected.count, 0, "e4 was the week before")
  assert.equal(trn.movements.Interview.count, 1)
  assert.equal(trn.opportunitiesFound.count, 1, "E did not come from a crawl")
  assert.equal(trn.hiresLoaded.count, 1)
  assert.deepEqual(r.unassigned.newCandidates.ids, ["C"])
  assert.ok(r.reconciliation.ok, JSON.stringify(r.reconciliation.checks))
})

test("cadence: Interested -> call for hr@ owners, never Martin; due 2 days", () => {
  const [a] = actionsForEvent(ev("e1", "A", "Interested", "2026-12-21"), cand("A"))
  assert.equal(a.title, "Call candidate back")
  assert.deepEqual(a.owners.map((o) => o.name.split(" ")[0]), ["Luke", "Cosmin"])
  assert.equal(a.dueOn, "2026-12-23")
  assert.ok(a.owners.every((o) => o.email !== APPROVER.email))
})

test("cadence: training@ candidate -> Ravi; Interview due 3 days", () => {
  const [a] = actionsForEvent(ev("e2", "B", "Interview", "2026-12-21"), cand("B", { candidateType: "employer-academy" }))
  assert.equal(a.title, "Arrange and confirm interview")
  assert.deepEqual(a.owners.map((o) => o.name.split(" ")[0]), ["Ravi"])
  assert.equal(a.dueOn, "2026-12-24")
})

test("cadence: Hired -> 3 onboarding actions due on start date, else +7; no action for Connected/Rejected", () => {
  const hired = actionsForEvent(ev("e3", "A", "Hired", "2026-12-21"), cand("A", { startDate: "2027-01-05" }))
  assert.equal(hired.length, 3)
  assert.ok(hired.every((h) => h.dueOn === "2027-01-05"))
  assert.equal(actionsForEvent(ev("e4", "A", "Hired", "2026-12-21"), cand("A"))[0].dueOn, "2026-12-28")
  assert.equal(actionsForEvent(ev("e5", "A", "Connected"), cand("A")).length, 0)
  assert.equal(actionsForEvent(ev("e6", "A", "Rejected"), cand("A")).length, 0)
})

test("cadence: type not set -> Luke/Cosmin with a set-type flag (not guessed); IDs idempotent", () => {
  const c = cand("C", { candidateType: null })
  const a = actionsForEvent(ev("e7", "C", "Interested"), c)
  const b = actionsForEvent(ev("e7", "C", "Interested"), c)
  assert.ok(a[0].flag?.includes("type not set"))
  assert.deepEqual(a.map((x) => x.id), b.map((x) => x.id))
})

test("stalled = open past due -> cadence exception to owners; movement and overdue both in report", () => {
  const candidates = [cand("A")]
  const events = [ev("e1", "A", "Interested", "2026-12-21")]
  const actions = deriveActions(candidates, events)
  assert.equal(stalledExceptions(actions, "2026-12-23").length, 0, "due today is not stalled")
  const ex = stalledExceptions(actions, "2026-12-25")
  assert.equal(ex.length, 1)
  assert.equal(ex[0].daysOverdue, 2)
  assert.ok(ex[0].owners.every((o) => o.email !== APPROVER.email))
  const r = weeklyLoopback({ candidates, events, actions, weekCommencing: "2026-12-21", today: "2026-12-25" })
  const cap = r.areas.find((x) => x.area === "Capacity")!
  assert.equal(cap.movements.Interested.count, 1)
  assert.equal(cap.overdue.count, 1)
  const done = actions.map((x) => ({ ...x, completedOn: "2026-12-22" }))
  assert.equal(stalledExceptions(done, "2026-12-25").length, 0)
})

test("board summary has counts only, no candidate names", () => {
  const r = weeklyLoopback({ candidates: [cand("Alice")], events: [], actions: [], weekCommencing: "2026-12-21", today: "2026-12-21" })
  assert.ok(!JSON.stringify(boardSummary(r)).includes("Alice"))
})

test("fact pack: numbers equal cited records; missing data is missing, never 0", () => {
  const { candidates, events } = previewSeed()
  const r = weeklyLoopback({ candidates, events, actions: [], weekCommencing: PREVIEW_SEED_WEEK, today: "2026-12-21" })
  const pack = buildFactPack(pipelineFactInputs(r, { available: true, previewSeed: true }), { weekEnding: "2026-12-26", generatedAt: "x" })
  assert.deepEqual(validatePipelineFacts(pack), [])
  const capNew = pack.facts.find((f) => f.key === "pipeline.capacity.new")!
  assert.equal(capNew.actual, 5)
  assert.ok(capNew.note!.includes("owner Cosmin") && capNew.note!.includes("PREVIEW SEED"))
  assert.ok(factLine(capNew).includes("SEED-21DEC-04"))

  const off = buildFactPack(pipelineFactInputs(r, { available: false, previewSeed: false, reason: "pipeline not live" }), {
    weekEnding: "2026-12-26",
    generatedAt: "x",
  })
  assert.ok(off.facts.length > 0)
  assert.ok(off.facts.every((f) => f.missing && f.actual === null && f.status === "insufficient-data"))
  assert.deepEqual(validatePipelineFacts(off), [])
  assert.equal(off.coverage.present, 0)
})

test("fact pack: a tampered number is caught", () => {
  const r = weeklyLoopback({ candidates: [cand("A")], events: [], actions: [], weekCommencing: "2026-12-21", today: "2026-12-21" })
  const pack = buildFactPack(pipelineFactInputs(r, { available: true, previewSeed: false }), { weekEnding: "2026-12-26", generatedAt: "x" })
  pack.facts[0] = { ...pack.facts[0], actual: 9 }
  assert.equal(validatePipelineFacts(pack).length, 1)
})

const SECRET = "test-secret"
const body = (o: object) => JSON.stringify({ submissionId: "sub-0001-abc", crawl: "barbers", crawledAt: "2026-12-21T09:31:00Z", ...o })
const empty = () => ({ submissionIds: new Set<string>(), seenIds: new Set<string>(), sourceUrls: new Set<string>() })

test("crawl intake: unsigned, wrong signature and unset secret rejected; correct signature accepted", () => {
  const raw = body({ items: [] })
  const now = 1_800_000_000_000
  const ts = String(now / 1000)
  assert.equal(verifyCrawlSignature({ timestamp: ts, signature: null, rawBody: raw, secret: SECRET, nowMs: now })?.status, 401)
  assert.equal(verifyCrawlSignature({ timestamp: ts, signature: "sha256=00", rawBody: raw, secret: SECRET, nowMs: now })?.status, 401)
  assert.equal(verifyCrawlSignature({ timestamp: ts, signature: signBody(SECRET, ts, raw), rawBody: raw, secret: undefined, nowMs: now })?.status, 503)
  assert.equal(verifyCrawlSignature({ timestamp: ts, signature: signBody(SECRET, ts, raw), rawBody: raw + " ", secret: SECRET, nowMs: now })?.status, 401)
  assert.equal(verifyCrawlSignature({ timestamp: ts, signature: signBody(SECRET, ts, raw), rawBody: raw, secret: SECRET, nowMs: now }), null)
})

test("crawl intake: dedupe by seen.json ID and source URL; duplicate submission rejected; week recorded", () => {
  const items = [
    { seenId: "s1", sourceUrl: "https://www.instagram.com/x/?utm=1", name: "X" },
    { seenId: "s1", sourceUrl: "https://example.com/other", name: "X again" },
    { seenId: "s2", sourceUrl: "https://WWW.instagram.com/x/", name: "Same URL" },
    { seenId: "s3", sourceUrl: "https://example.com/y", name: "Y", candidateType: "training-prospect", location: "Sheffield", handle: "@y" },
  ]
  const r = parseCrawlBatch(body({ items }), empty())
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(r.accepted.map((a) => a.seenId), ["s1", "s3"])
  assert.deepEqual(r.duplicates.map((d) => d.seenId), ["s1", "s2"])
  assert.equal(r.week, "2026-12-21")
  assert.deepEqual(r.accepted[0].missing, ["handle", "location", "candidate type"])
  const cands = intakeToCandidates(r)
  assert.equal(cands[0].sourceCrawl, "barbers")
  assert.equal(cands[0].crawlRunAt, "2026-12-21T09:31:00Z")
  assert.equal(cands[0].stage, "Connected")

  const seen = { submissionIds: new Set(["sub-0001-abc"]), seenIds: new Set<string>(), sourceUrls: new Set<string>() }
  const dup = parseCrawlBatch(body({ items: [] }), seen)
  assert.ok(!dup.ok && dup.status === 409)
  const again = parseCrawlBatch(body({ submissionId: "sub-0002-abc", items: [items[3]] }), {
    ...empty(),
    seenIds: new Set(["s3"]),
  })
  assert.ok(again.ok && again.accepted.length === 0 && again.duplicates.length === 1)
  assert.equal(normaliseSourceUrl("ftp://x"), null)
})

test("crawl intake: malformed batches rejected", () => {
  assert.equal((parseCrawlBatch("not json", empty()) as { status: number }).status, 400)
  assert.equal((parseCrawlBatch(body({ crawl: "shops", items: [] }), empty()) as { status: number }).status, 400)
  assert.equal((parseCrawlBatch(body({ items: [{ seenId: "a", name: "b" }] }), empty()) as { status: number }).status, 400)
})

test("preview seed ties exactly to the 21 Dec list: 8 people, no invented candidates", () => {
  const { candidates, events } = previewSeed()
  const reported = [...CRAWL_21_DEC_SHOPS, ...CRAWL_21_DEC_TRAINEES].map((c) => c.name)
  assert.deepEqual(candidates.map((c) => c.name), reported)
  assert.equal(new Set(candidates.map((c) => c.name)).size, 8)
  assert.equal(SEED_RECONCILIATION.distinctPeople, 8)
  assert.ok(candidates.every((c) => c.previewSeed && c.sourceRef === null && c.crawlRunAt === null))
  assert.equal(events.length, 8)

  const r = weeklyLoopback({ candidates, events, actions: [], weekCommencing: PREVIEW_SEED_WEEK, today: "2026-12-21" })
  assert.ok(r.reconciliation.ok)
  assert.equal(r.group.newCandidates.count, 8)
  assert.equal(r.group.newByType["barber-chair"].count, 5)
  assert.equal(r.group.newByType["type-not-set"].count, 3)
  assert.equal(r.group.newByType["training-prospect"].count, 0)
  assert.equal(r.group.newByType["apprentice-placement"].count, 0)
  assert.equal(r.group.newByCrawl.barbers.count, 3)
  assert.equal(r.group.newByCrawl.training.count, 5)
  assert.equal(r.group.newByCrawl.apprenticeships.count, 0)
  const by = Object.fromEntries(r.areas.map((a) => [a.area, a.newCandidates.count]))
  assert.deepEqual(by, { Capacity: 5, People: 5, Training: 0 })
  assert.equal(r.group.movements.Connected.count, 8)
  assert.equal(deriveActions(candidates, events).length, 0, "Connected creates no owner action")
})
