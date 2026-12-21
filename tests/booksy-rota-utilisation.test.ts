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
import { MOCK_BOOKED_HOURS, MOCK_BOOKSY, MOCK_EXCEPTIONS, MOCK_MANUAL, MOCK_STAFF, BOOKSY_MOCK_WEEK } from "./fixtures/booksy-rota-fixture"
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

test("fixture (not real) data never becomes a Muse fact", () => {
  const { days } = rota()
  const u = siteUtilisation({ siteId: 1, siteName: "S", weekCommencing: BOOKSY_MOCK_WEEK, days, bookedHours: 57.6 })
  const pack = buildFactPack(utilisationFactInputs([u], { real: false, reason: "Booksy not connected; preview uses mock" }), {
    weekEnding: "2026-12-19",
    generatedAt: "2026-12-21",
  })
  assert.equal(pack.facts[0].actual, null)
  assert.equal(pack.facts[0].missing, true)
})

// --- Booksy snapshot 21 Dec 2026 (real week totals) ---------------------------

import {
  BOOKSY_SNAPSHOT_LABEL,
  BOOKSY_SNAPSHOT_SOURCE_DATE,
  BOOKSY_SNAPSHOT_WEEK,
  CHESTERFIELD,
  WOODSEATS,
  SNAPSHOT_SITES,
  allBarberUtilisation,
  personAvailableMinutes,
  personRef,
  reconcile,
  snapshotFlags,
  snapshotNextWeekUtilisation,
  snapshotSiteUtilisation,
} from "../lib/rota/booksy-snapshot-21dec-shared"
import { barberUtilisation, capacityFlags, lowUtilisationFlags } from "../lib/rota/booksy-rota-shared"
import { barberUtilisationFactInputs } from "../lib/muse/utilisation-facts-shared"

const snapSrc = { real: true, reason: "", source: BOOKSY_SNAPSHOT_LABEL, sourceDate: BOOKSY_SNAPSHOT_SOURCE_DATE }

test("snapshot site utilisation on stated totals: Chesterfield 65.5%, Woodseats 52.8%", () => {
  const c = snapshotSiteUtilisation(CHESTERFIELD)
  assert.equal(c.utilisationPct, 65.5)
  assert.equal(c.utilisationPct, CHESTERFIELD.stated.pct)
  assert.equal(CHESTERFIELD.stated.availableMinutes, 157 * 60 + 55)
  assert.equal(CHESTERFIELD.stated.bookedMinutes, 103 * 60 + 25)
  assert.equal(CHESTERFIELD.stated.appointments, 149)
  const w = snapshotSiteUtilisation(WOODSEATS)
  assert.equal(w.utilisationPct, 52.8)
  assert.equal(WOODSEATS.stated.appointments, 70)
  assert.equal(c.weekCommencing, BOOKSY_SNAPSHOT_WEEK)
})

test("snapshot next week: Chesterfield ~42.9% (approx), Woodseats 20.8%", () => {
  const c = snapshotNextWeekUtilisation(CHESTERFIELD)
  assert.equal(c.utilisationPct, 42.9)
  assert.equal(CHESTERFIELD.nextWeek.bookedApprox, true)
  assert.match(CHESTERFIELD.nextWeek.approxNote!, /26 counted vs Booksy header 27/)
  assert.equal(snapshotNextWeekUtilisation(WOODSEATS).utilisationPct, 20.8)
  assert.equal(WOODSEATS.nextWeek.bookedApprox, false)
  assert.ok(snapshotFlags().some((f) => f.kind === "next-week-approx" && f.siteId === 1))
})

test("per-barber utilisation: Cosmin 93.6, Wendy 87.8, Mario 86.9, Lewis 85.1", () => {
  const rows = allBarberUtilisation()
  const pct = (site: number, ref: string) => rows.find((r) => r.siteId === site && r.ref === ref)!.utilisationPct
  assert.equal(pct(1, "cosmin"), 93.6)
  assert.equal(pct(3, "wendy"), 87.8)
  assert.equal(pct(1, "mario"), 86.9)
  assert.equal(pct(1, "lewis"), 85.1)
  assert.equal(pct(1, "alex"), 71.7)
  assert.equal(pct(1, "ravi"), 47.6)
  assert.equal(pct(1, "ellis"), 59)
  assert.equal(pct(3, "luke"), 65.2)
  assert.equal(pct(3, "logan"), 5.4)
  // non-barber and 0h rows are not per-barber utilisation rows
  assert.ok(!rows.some((r) => r.ref === "reception" || r.ref === "ltz-academy"))
  assert.ok(!rows.some((r) => r.siteId === 3 && r.ref === "mario"))
  assert.equal(barberUtilisation({ ref: "x", name: "x", siteId: 1, availableMinutes: 0, bookedMinutes: 0, appointments: 0 }).utilisationPct, null)
})

test("per-barber >80% flags exist but there is NO site hire call (both sites <75%)", () => {
  const caps = capacityFlags(allBarberUtilisation())
  assert.deepEqual(caps.map((f) => f.name), ["Cosmin", "Wendy", "Mario", "Lewis"])
  assert.ok(caps.every((f) => f.detail.includes("not a site hire call")))
  for (const s of SNAPSHOT_SITES) {
    const u = snapshotSiteUtilisation(s)
    assert.equal(u.band, "below-watch")
    assert.equal(hireCallFor(u, previewSeed().candidates), null)
  }
  // exactly 80% is not "over 80"
  assert.equal(capacityFlags([barberUtilisation({ ref: "e", name: "E", siteId: 1, availableMinutes: 600, bookedMinutes: 480, appointments: 1 })]).length, 0)
})

test("Logan Woodseats low-utilisation flag (5.4% now, 0% next week); short 4h shifts are not outliers", () => {
  const low = snapshotFlags().filter((f) => f.kind === "low-utilisation")
  assert.equal(low.length, 1)
  assert.equal(low[0].kind === "low-utilisation" && low[0].siteId, 3)
  assert.match(low[0].detail, /Logan 5\.4% on 28h available; next week 0%/)
  assert.equal(lowUtilisationFlags(allBarberUtilisation().filter((r) => r.siteId === 1)).length, 0)
})

test("Time Reservations are excluded from booked and listed separately", () => {
  const cosmin = CHESTERFIELD.rows.find((r) => r.person === "cosmin")!
  assert.equal(cosmin.bookedMinutes, 20 * 60 + 35)
  assert.equal(cosmin.timeReservationMinutes, 3 * 60 + 15)
  const ravi = allBarberUtilisation().find((r) => r.siteId === 1 && r.ref === "ravi")!
  assert.equal(ravi.bookedMinutes, 13 * 60 + 20) // 15h of reservations not added
  assert.equal(CHESTERFIELD.timeReservationTotalMinutes, 47 * 60 + 45)
  assert.equal(WOODSEATS.timeReservationTotalMinutes, 7 * 60 + 10)
  const sumBooked = CHESTERFIELD.rows.filter((r) => r.kind === "barber").reduce((s, r) => s + r.bookedMinutes, 0)
  assert.equal(sumBooked, CHESTERFIELD.stated.bookedMinutes)
  const tr = snapshotFlags().filter((f) => f.kind === "time-reservations-excluded")
  assert.equal(tr.length, 2)
  assert.ok(tr.every((f) => f.detail.includes("Martin to decide")))
})

test("cross-site overlap: Luke and Logan 28h unique, not 32h", () => {
  for (const p of ["luke", "logan"]) {
    const a = personAvailableMinutes(p)
    assert.equal(a.grossMinutes, 32 * 60)
    assert.equal(a.overlapMinutes, 4 * 60)
    assert.equal(a.uniqueMinutes, 28 * 60)
  }
  assert.equal(personAvailableMinutes("cosmin").uniqueMinutes, 22 * 60)
  const ov = snapshotFlags().filter((f) => f.kind === "cross-site-overlap")
  assert.deepEqual(ov.map((f) => f.name), ["Luke", "Logan"])
  assert.ok(ov.every((f) => /28h unique \(gross 32h − 4h overlap\)/.test(f.detail)))
})

test("bookings outside shifts are flagged and booked is not capped", () => {
  const f = snapshotFlags().filter((x) => x.kind === "outside-shift")
  assert.equal(f.length, 1)
  assert.match(f[0].detail, /Cosmin Mon 21 Dec: 2h shift, 2h40m booked/)
  const cosmin = allBarberUtilisation().find((r) => r.ref === "cosmin")!
  assert.equal(cosmin.bookedMinutes, 1235)
})

test("Chesterfield 4h reconciliation gap = LTZ Academy row; nothing adjusted", () => {
  const r = reconcile(CHESTERFIELD)
  assert.equal(r.barberRowsAvailableMinutes, 153 * 60 + 55)
  assert.equal(r.statedAvailableMinutes, 157 * 60 + 55)
  assert.equal(r.gapMinutes, 240)
  assert.deepEqual(r.explainedBy, ["LTZ Academy"])
  assert.equal(r.bookedGapMinutes, 0)
  assert.equal(snapshotSiteUtilisation(CHESTERFIELD).availableHours * 60, CHESTERFIELD.stated.availableMinutes)
  assert.equal(reconcile(WOODSEATS).gapMinutes, 0)
  const gaps = snapshotFlags().filter((f) => f.kind === "reconciliation-gap")
  assert.equal(gaps.length, 1)
  assert.match(gaps[0].detail, /153h55m, 4h short of the stated site total 157h55m — exactly the LTZ Academy 4h row/)
})

test("snapshot utilisation facts are citable with source 'Booksy snapshot 21 Dec 2026'", () => {
  const pack = buildFactPack(
    [
      ...utilisationFactInputs(SNAPSHOT_SITES.map(snapshotSiteUtilisation), snapSrc),
      ...barberUtilisationFactInputs(
        allBarberUtilisation(),
        { weekCommencing: BOOKSY_SNAPSHOT_WEEK, siteName: (id) => (id === 1 ? "Chesterfield" : "Woodseats"), refFor: (r) => personRef(r.siteId === 1 ? CHESTERFIELD : WOODSEATS, r.ref) },
        snapSrc,
      ),
    ],
    { weekEnding: "2026-12-26", generatedAt: "2026-12-21" },
  )
  const site = (id: number) => pack.facts.find((f) => f.key === `capacity.utilisation.site-${id}`)!
  assert.equal(site(1).actual, 65.5)
  assert.equal(site(3).actual, 52.8)
  assert.equal(site(1).missing, false)
  assert.ok(site(1).source.startsWith("Booksy snapshot 21 Dec 2026"))
  assert.ok(site(1).recordIds.length > 0)
  const cos = pack.facts.find((f) => f.key === "capacity.utilisation.barber.site-1.cosmin")!
  assert.equal(cos.actual, 93.6)
  assert.match(cos.note ?? "", /per-barber capacity flag/)
  assert.ok(pack.facts.every((f) => !/mock/i.test(f.source)))
  // the same rows from an unreal source stay missing
  const off = buildFactPack(utilisationFactInputs([snapshotSiteUtilisation(CHESTERFIELD)], { real: false, reason: "not live" }), { weekEnding: "2026-12-26", generatedAt: "2026-12-21" })
  assert.equal(off.facts[0].actual, null)
})
