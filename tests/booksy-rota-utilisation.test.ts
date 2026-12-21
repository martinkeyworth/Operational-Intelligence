import { test } from "node:test"
import assert from "node:assert/strict"
import {
  HIRE_CALL_OWNERS,
  bandFor,
  deriveRota,
  hireCallFor,
  hoursBetween,
  isHireCallStalled,
  pipelineLink,
  siteUtilisation,
  stageSummary,
  validateException,
  type RotaDay,
} from "../lib/rota/booksy-rota-shared"
import { MOCK_BOOKED_HOURS, MOCK_BOOKSY, MOCK_EXCEPTIONS, MOCK_MANUAL, MOCK_STAFF, BOOKSY_MOCK_WEEK } from "../lib/rota/booksy-mock-shared"
import { previewSeed } from "../lib/recruitment/loopback-seed-shared"
import { APPROVER } from "../lib/recruitment/pipeline-shared"
import { buildFactPack } from "../lib/muse/fact-pack-shared"
import { utilisationFactInputs } from "../lib/muse/utilisation-facts-shared"

const rota = () => deriveRota({ staff: MOCK_STAFF, booksy: MOCK_BOOKSY, manual: MOCK_MANUAL, exceptions: MOCK_EXCEPTIONS })

const day = (siteId: number, hours: number, ref = "X"): RotaDay => ({
  staffRef: ref, staffName: ref, siteId, date: BOOKSY_MOCK_WEEK, start: "09:00", end: "17:00", hours, source: "booksy", sourceRef: ref, exceptions: [],
})

test("hoursBetween rejects bad or reversed times", () => {
  assert.equal(hoursBetween("09:00", "17:30"), 8.5)
  assert.equal(hoursBetween("17:00", "09:00"), null)
  assert.equal(hoursBetween("9am", "17:00"), null)
})

test("utilisation = booked / Booksy available hours for the site and week", () => {
  const { days } = rota()
  const soresby = siteUtilisation({ siteId: 1, siteName: "Soresby", weekCommencing: BOOKSY_MOCK_WEEK, days, bookedHours: MOCK_BOOKED_HOURS[1] })
  assert.equal(soresby.availableHours, 72)
  assert.equal(soresby.utilisationPct, 80)
  const woodseats = siteUtilisation({ siteId: 3, siteName: "Woodseats", weekCommencing: BOOKSY_MOCK_WEEK, days, bookedHours: MOCK_BOOKED_HOURS[3] })
  assert.equal(woodseats.availableHours, 64)
  assert.equal(woodseats.utilisationPct, 76.6)
  assert.equal(woodseats.band, "watch")
})

test("apprentice manual hours are not in the bookable denominator", () => {
  const { days } = rota()
  assert.equal(days.filter((d) => d.source === "manual").reduce((s, d) => s + d.hours, 0), 18)
  assert.equal(siteUtilisation({ siteId: 1, siteName: "S", weekCommencing: BOOKSY_MOCK_WEEK, days, bookedHours: 0 }).availableHours, 72)
})

test("missing booked hours or zero available is missing, never 0%", () => {
  assert.equal(bandFor(null, 72), "missing")
  assert.equal(bandFor(10, 0), "missing")
  const u = siteUtilisation({ siteId: 9, siteName: "None", weekCommencing: BOOKSY_MOCK_WEEK, days: [], bookedHours: 5 })
  assert.equal(u.utilisationPct, null)
})

test("watch vs hire-call boundaries: 74.9 / 75.0 / 79.9 / 80.0", () => {
  assert.equal(bandFor(74.9, 100), "below-watch")
  assert.equal(bandFor(75, 100), "watch")
  assert.equal(bandFor(79.9, 100), "watch")
  assert.equal(bandFor(80, 100), "hire-call")
  // 79.95% must not round up into the hire band
  assert.equal(bandFor(79.95, 100), "watch")
})

test("hire call only at >= 80%, owned by Cosmin + Luke, never Martin", () => {
  const seed = previewSeed()
  const watch = siteUtilisation({ siteId: 3, siteName: "W", weekCommencing: BOOKSY_MOCK_WEEK, days: [day(3, 100)], bookedHours: 79.9 })
  assert.equal(hireCallFor(watch, seed.candidates), null)
  const hot = siteUtilisation({ siteId: 1, siteName: "S", weekCommencing: BOOKSY_MOCK_WEEK, days: [day(1, 100)], bookedHours: 80 })
  const action = hireCallFor(hot, seed.candidates)!
  assert.ok(action)
  assert.deepEqual(action.owners.map((o) => o.name.split(" ")[0]).sort(), ["Cosmin", "Luke"])
  assert.ok(action.owners.every((o) => o.email !== APPROVER.email))
  assert.ok(HIRE_CALL_OWNERS.every((o) => o.email !== APPROVER.email))
  assert.equal(action.dueOn, "2026-12-16")
  assert.equal(action.id, `HIRE-1-${BOOKSY_MOCK_WEEK}`)
})

test("hire call links to current pipeline candidates from the preview seed", () => {
  const seed = previewSeed()
  const link = pipelineLink(seed.candidates)
  assert.equal(link.openCandidates, 8)
  assert.equal(link.barberChair, 5)
  assert.equal(link.typeNotSet, 3)
  assert.equal(link.byStage.Connected, 8)
  assert.equal(link.byStage.Interested, 0)
  assert.equal(link.byStage.Interview, 0)
  assert.equal(link.previewSeed, true)
  assert.equal(stageSummary(link), "8 Connected")
  const moved = seed.candidates.map((c, i) => (i === 0 ? { ...c, stage: "Interested" as const } : i === 1 ? { ...c, stage: "Rejected" as const } : c))
  const l2 = pipelineLink(moved)
  assert.equal(l2.openCandidates, 7)
  assert.equal(l2.byStage.Interested, 1)
  assert.ok(!l2.candidateIds.includes(seed.candidates[1].id))
})

test("hire call stalls after its due date", () => {
  const hot = siteUtilisation({ siteId: 1, siteName: "S", weekCommencing: BOOKSY_MOCK_WEEK, days: [day(1, 10)], bookedHours: 9 })
  const a = hireCallFor(hot, [])!
  assert.equal(isHireCallStalled(a, "2026-12-16"), false)
  assert.equal(isHireCallStalled(a, "2026-12-17"), true)
  assert.equal(isHireCallStalled({ ...a, completedOn: "2026-12-16" }, "2026-12-20"), false)
})

test("conflict rule: Booksy wins for barbers, manual wins for apprentices", () => {
  const { days, conflicts } = rota()
  assert.ok(conflicts.some((c) => c.kind === "manual-ignored" && c.ref === "MOCK-MAN-A-MON"))
  assert.ok(!days.some((d) => d.sourceRef === "MOCK-MAN-A-MON"))
  assert.ok(days.filter((d) => d.staffRef === "MOCK-S1-AP").every((d) => d.source === "manual"))
  const apprenticeOnBooksy = { ...MOCK_BOOKSY[0], staffRef: "MOCK-S1-AP", sourceSnapshotId: "SNAP-AP" }
  const r = deriveRota({ staff: MOCK_STAFF, booksy: [apprenticeOnBooksy], manual: [], exceptions: [] })
  assert.equal(r.days.length, 0)
  assert.equal(r.conflicts[0].kind, "booksy-ignored")
})

test("manager exception is recorded with reason, date and who, and never changes Booksy hours", () => {
  const { days } = rota()
  const flagged = days.find((d) => d.exceptions.length > 0)!
  assert.equal(flagged.hours, 8)
  assert.equal(flagged.source, "booksy")
  assert.equal(flagged.exceptions[0].flaggedBy, "Sample site manager")
  assert.ok(flagged.exceptions[0].reason.length > 0)
  assert.deepEqual(validateException({ staffRef: "x", date: "2026-12-15", flaggedOn: "2026-12-15", flaggedBy: "", reason: " " }).length, 2)
  const r = deriveRota({
    staff: MOCK_STAFF,
    booksy: MOCK_BOOKSY,
    manual: [],
    exceptions: [{ id: "E", staffRef: "MOCK-S1-B", date: "2026-12-19", reason: "r", flaggedOn: "2026-12-15", flaggedBy: "m" }],
  })
  assert.equal(r.rejectedExceptions.length, 1)
})

test("mock Booksy data never becomes a Muse fact", () => {
  const { days } = rota()
  const u = siteUtilisation({ siteId: 1, siteName: "S", weekCommencing: BOOKSY_MOCK_WEEK, days, bookedHours: 57.6 })
  const pack = buildFactPack(utilisationFactInputs([u], { real: false, reason: "Booksy not connected; preview uses mock" }), {
    weekEnding: "2026-12-19",
    generatedAt: "2026-12-21",
  })
  assert.equal(pack.facts[0].actual, null)
  assert.equal(pack.facts[0].missing, true)
})
