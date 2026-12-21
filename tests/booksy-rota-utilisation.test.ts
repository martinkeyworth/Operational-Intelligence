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
// Martin's ruling 21 Dec 2026: utilisation = (booked + Time Reservations) / available.

import {
  BOOKSY_SNAPSHOT_LABEL,
  BOOKSY_SNAPSHOT_SOURCE_DATE,
  BOOKSY_SNAPSHOT_WEEK,
  SORESBY,
  WOODSEATS,
  SNAPSHOT_SITES,
  allBarberUtilisation,
  bookedOnlyComparison,
  personAvailableMinutes,
  personRef,
  reconcile,
  reservationSensitivity,
  siteAvailableMinutes,
  snapshotFlags,
  snapshotNextWeekUtilisation,
  snapshotSiteUtilisation,
} from "../lib/rota/booksy-snapshot-21dec-shared"
import { BOOKSY_SITES, UTILISATION_RULE, barberUtilisation, capacityFlags, lowUtilisationFlags, splitLabel } from "../lib/rota/booksy-rota-shared"
import { barberUtilisationFactInputs } from "../lib/muse/utilisation-facts-shared"

const snapSrc = { real: true, reason: "", source: BOOKSY_SNAPSHOT_LABEL, sourceDate: BOOKSY_SNAPSHOT_SOURCE_DATE }
const m = (hh: number, mm = 0) => hh * 60 + mm
const mins = (h: number | null) => Math.round((h ?? NaN) * 60)

test("rule: Time Reservations count; stated wherever utilisation is described", () => {
  assert.match(UTILISATION_RULE, /\(client booked hours \+ Time Reservation hours\) ÷ available hours/)
  assert.match(UTILISATION_RULE, /never capped/)
  assert.match(UTILISATION_RULE, /exclude Reception and LTZ Academy/)
})

test("Soresby shop-wide: 103h25 booked + 36h05 TR = 139h30 of 153h55 = 90.6%", () => {
  const u = snapshotSiteUtilisation(SORESBY)
  assert.equal(u.siteName, "Soresby")
  assert.equal(mins(u.availableHours), 9235)
  assert.equal(mins(u.bookedHours), 6205)
  assert.equal(mins(u.reservationHours), 2165)
  assert.equal(mins(u.occupiedHours), 8370)
  assert.equal(u.utilisationPct, 90.6)
  assert.equal(u.band, "hire-call")
  assert.equal(splitLabel(u), "103h25m booked + 36h05m Time Reservations = 139h30m of 153h55m available")
  assert.equal(u.weekCommencing, BOOKSY_SNAPSHOT_WEEK)
  assert.ok(!BOOKSY_SITES.some((s) => /Chesterfield/.test(s.siteName)))
})

test("Soresby denominator excludes Reception + LTZ Academy; stated 157h55 never overrides it", () => {
  assert.equal(siteAvailableMinutes(SORESBY), m(153, 55))
  assert.equal(SORESBY.stated.availableMinutes, m(157, 55))
  // stated total would give 88.3% — must not be used
  assert.equal(Math.round((8370 / SORESBY.stated.availableMinutes) * 1000) / 10, 88.3)
  assert.notEqual(snapshotSiteUtilisation(SORESBY).utilisationPct, 88.3)
  assert.deepEqual(bookedOnlyComparison(SORESBY), { statedPct: 65.5, computedPct: 67.2 })
  // Reception's 10h Time Reservation is not in the site total
  const reception = SORESBY.rows.find((r) => r.person === "reception")!
  assert.equal(reception.kind, "non-barber")
  assert.equal(reception.timeReservationMinutes, m(10))
  const tr = snapshotFlags().find((f) => f.kind === "time-reservations-counted" && f.siteId === 1)!
  assert.match(tr.detail, /excluded from the site total as non-barber: Reception 10h/)
})

test("Woodseats shop-wide: 44h20 booked + 7h10 TR = 51h30 of 84h = 61.3%, no watch, no hire call", () => {
  const u = snapshotSiteUtilisation(WOODSEATS)
  assert.equal(mins(u.availableHours), 5040)
  assert.equal(mins(u.bookedHours), 2660)
  assert.equal(mins(u.reservationHours), 430)
  assert.equal(mins(u.occupiedHours), 3090)
  assert.equal(u.utilisationPct, 61.3)
  assert.equal(u.band, "below-watch")
  assert.equal(hireCallFor(u, previewSeed().candidates), null)
  assert.equal(reconcile(WOODSEATS).reservationGapMinutes, 0)
})

test("per-barber (booked + TR) / own available, uncapped", () => {
  const rows = allBarberUtilisation()
  const get = (site: number, ref: string) => rows.find((r) => r.siteId === site && r.ref === ref)!
  const expect: [number, string, number, number, number, number, number][] = [
    [1, "lewis", m(23, 50), m(1, 30), m(25, 20), m(28), 90.5],
    [1, "alex", m(14, 20), m(3, 30), m(17, 50), m(20), 89.2],
    [1, "ravi", m(13, 20), m(15), m(28, 20), m(28), 101.2],
    [1, "mario", m(24, 15), m(3, 15), m(27, 30), m(27, 55), 98.5],
    [1, "cosmin", m(20, 35), m(3, 15), m(23, 50), m(22), 108.3],
    [1, "ellis", m(7, 5), m(1, 15), m(8, 20), m(12), 69.4],
    [1, "logan", 0, 0, 0, m(4), 0],
    [1, "luke", 0, m(10), m(10), m(4), 250],
    [1, "rossco", 0, 0, 0, m(4), 0],
    [1, "martin", 0, 0, 0, m(4), 0],
    [3, "luke", m(18, 15), m(3, 35), m(21, 50), m(28), 78],
    [3, "logan", m(1, 30), m(1), m(2, 30), m(28), 8.9],
    [3, "wendy", m(24, 35), m(2, 35), m(27, 10), m(28), 97],
  ]
  for (const [site, ref, booked, tr, occ, avail, pct] of expect) {
    const r = get(site, ref)
    assert.deepEqual([r.bookedMinutes, r.reservationMinutes, r.occupiedMinutes, r.availableMinutes, r.utilisationPct], [booked, tr, occ, avail, pct], `${ref}@${site}`)
  }
  assert.ok(!rows.some((r) => r.ref === "reception" || r.ref === "ltz-academy"))
  assert.ok(!rows.some((r) => r.siteId === 3 && r.ref === "mario"))
  assert.equal(barberUtilisation({ ref: "x", name: "x", siteId: 1, availableMinutes: 0, bookedMinutes: 0, appointments: 0, reservationMinutes: 0 }).utilisationPct, null)
})

test("over-100% flagged, never capped: Ravi 101.2, Cosmin 108.3, Luke (Soresby) 250", () => {
  const over = snapshotFlags().filter((f) => f.kind === "over-100")
  assert.deepEqual(over.map((f) => f.kind === "over-100" && [f.name, f.utilisationPct]), [["Ravi", 101.2], ["Cosmin", 108.3], ["Luke", 250]])
  assert.ok(over.every((f) => /not capped/.test(f.detail)))
  const out = snapshotFlags().filter((f) => f.kind === "reservation-outside-shift")
  assert.equal(out.length, 1)
  assert.match(out[0].detail, /10h Time Reservation Thu 24 Dec 09:00–19:00 against a 4h shift/)
  assert.match(out[0].detail, /250\.0%/)
})

test("sensitivity: Soresby stays >= 80% without Luke's TR (84.1%) or capped at his shift (86.7%)", () => {
  const [excl, capped] = reservationSensitivity(SORESBY, "luke")
  assert.equal(excl.occupiedMinutes, m(129, 30))
  assert.equal(excl.pct, 84.1)
  assert.equal(excl.stillHireCall, true)
  assert.equal(capped.pct, 86.7)
  assert.equal(capped.stillHireCall, true)
  assert.equal(snapshotFlags().filter((f) => f.kind === "sensitivity").length, 2)
})

test("Soresby TR reconciliation: rows 37h45 vs stated 36h05 (1h40 gap) — stated used, gap flagged, both >= 80%", () => {
  const r = reconcile(SORESBY)
  assert.equal(r.barberRowsReservationMinutes, m(37, 45))
  assert.equal(r.statedReservationMinutes, m(36, 5))
  assert.equal(r.reservationGapMinutes, -100)
  const g = snapshotFlags().find((f) => f.kind === "reservation-gap")!
  assert.match(g.detail, /1h40m gap/)
  assert.match(g.detail, /90\.6%; on the per-barber rows it would be 91\.7%/)
})

test("capacity flags are per-barber background only; Logan Woodseats 8.9% low outlier", () => {
  const caps = capacityFlags(allBarberUtilisation())
  assert.deepEqual(caps.map((f) => `${f.name}@${f.siteId}`), ["Luke@1", "Cosmin@1", "Ravi@1", "Mario@1", "Wendy@3", "Lewis@1", "Alex@1"])
  assert.ok(caps.every((f) => f.detail.includes("not a site hire call")))
  // a single barber over 80% never creates a hire call on its own: Woodseats has Wendy 97% but no hire call
  assert.equal(hireCallFor(snapshotSiteUtilisation(WOODSEATS), []), null)
  assert.equal(capacityFlags([barberUtilisation({ ref: "e", name: "E", siteId: 1, availableMinutes: 600, bookedMinutes: 400, appointments: 1, reservationMinutes: 80 })]).length, 0)
  const low = snapshotFlags().filter((f) => f.kind === "low-utilisation")
  assert.equal(low.length, 1)
  assert.match(low[0].detail, /Logan 8\.9% \(1h30m booked \+ 1h Time Reservations = 2h30m of 28h\); next week 0% booked only/)
  assert.equal(lowUtilisationFlags(allBarberUtilisation().filter((r) => r.siteId === 1)).length, 0)
})

test("Soresby hire call triggers for Cosmin + Luke (never Martin), linked to pipeline", () => {
  const seed = previewSeed()
  const a = hireCallFor(snapshotSiteUtilisation(SORESBY), seed.candidates)!
  assert.ok(a)
  assert.equal(a.utilisationPct, 90.6)
  assert.equal(a.id, "HIRE-1-2026-12-21")
  assert.equal(a.dueOn, "2026-12-23")
  assert.match(a.title, /Soresby at 90\.6% shop-wide utilisation \(103h25m booked \+ 36h05m Time Reservations = 139h30m of 153h55m available\)/)
  assert.deepEqual(a.owners.map((o) => o.name.split(" ")[0]).sort(), ["Cosmin", "Luke"])
  assert.ok(a.owners.every((o) => o.email !== APPROVER.email))
  assert.equal(a.pipeline.openCandidates, 8)
})

test("next week stays booked-only (TR not extracted) and is labelled so", () => {
  const c = snapshotNextWeekUtilisation(SORESBY)
  assert.equal(c.reservationHours, null)
  assert.equal(c.utilisationPct, 42.9)
  assert.match(splitLabel(c), /Time Reservations not extracted/)
  assert.equal(snapshotNextWeekUtilisation(WOODSEATS).utilisationPct, 20.8)
  assert.ok(snapshotFlags().some((f) => f.kind === "next-week-approx" && f.siteId === 1 && /booked only/.test(f.detail)))
})

test("cross-site overlap: Luke and Logan 28h unique, not 32h", () => {
  for (const p of ["luke", "logan"]) {
    const a = personAvailableMinutes(p)
    assert.equal(a.grossMinutes, 32 * 60)
    assert.equal(a.overlapMinutes, 4 * 60)
    assert.equal(a.uniqueMinutes, 28 * 60)
  }
  const ov = snapshotFlags().filter((f) => f.kind === "cross-site-overlap")
  assert.deepEqual(ov.map((f) => f.name), ["Luke", "Logan"])
  assert.ok(ov.every((f) => /Soresby shift/.test(f.detail)))
})

test("bookings outside shifts still flagged; booked not capped", () => {
  const f = snapshotFlags().filter((x) => x.kind === "outside-shift")
  assert.equal(f.length, 1)
  assert.match(f[0].detail, /Cosmin Mon 21 Dec: 2h shift, 2h40m booked/)
})

test("availability reconciliation: Soresby 4h gap = LTZ Academy; site uses barber rows", () => {
  const r = reconcile(SORESBY)
  assert.equal(r.gapMinutes, 240)
  assert.deepEqual(r.explainedBy, ["LTZ Academy"])
  assert.equal(r.bookedGapMinutes, 0)
  assert.equal(mins(snapshotSiteUtilisation(SORESBY).availableHours), r.barberRowsAvailableMinutes)
  const gaps = snapshotFlags().filter((f) => f.kind === "reconciliation-gap")
  assert.equal(gaps.length, 1)
  assert.match(gaps[0].detail, /Site utilisation uses the barber rows \(153h55m\)/)
  assert.ok(!snapshotFlags().some((f) => (f.kind as string) === "time-reservations-excluded"))
})

test("Muse facts: new figures, rule and booked/TR split in notes", () => {
  const pack = buildFactPack(
    [
      ...utilisationFactInputs(SNAPSHOT_SITES.map(snapshotSiteUtilisation), snapSrc),
      ...barberUtilisationFactInputs(
        allBarberUtilisation(),
        { weekCommencing: BOOKSY_SNAPSHOT_WEEK, siteName: (id) => (id === 1 ? "Soresby" : "Woodseats"), refFor: (r) => personRef(r.siteId === 1 ? SORESBY : WOODSEATS, r.ref) },
        snapSrc,
      ),
    ],
    { weekEnding: "2026-12-26", generatedAt: "2026-12-21" },
  )
  const site = (id: number) => pack.facts.find((f) => f.key === `capacity.utilisation.site-${id}`)!
  assert.equal(site(1).actual, 90.6)
  assert.equal(site(3).actual, 61.3)
  assert.match(site(1).note ?? "", /Time Reservation hours\) ÷ available/)
  assert.match(site(1).note ?? "", /103h25m booked \+ 36h05m Time Reservations = 139h30m/)
  assert.ok(site(1).source.startsWith("Booksy snapshot 21 Dec 2026"))
  const luke = pack.facts.find((f) => f.key === "capacity.utilisation.barber.site-1.luke")!
  assert.equal(luke.actual, 250)
  assert.match(luke.note ?? "", /0h booked \+ 10h Time Reservations = 10h of 4h/)
  assert.match(luke.note ?? "", /OVER 100%/)
  assert.ok(pack.facts.every((f) => !/mock/i.test(f.source)))
  const off = buildFactPack(utilisationFactInputs([snapshotSiteUtilisation(SORESBY)], { real: false, reason: "not live" }), { weekEnding: "2026-12-26", generatedAt: "2026-12-21" })
  assert.equal(off.facts[0].actual, null)
})
