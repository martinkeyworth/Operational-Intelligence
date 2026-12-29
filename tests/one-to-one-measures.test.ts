import { test } from "node:test"
import assert from "node:assert/strict"
import {
  WOW_STARTS_NEXT_WEEK,
  cadenceMeasure,
  completedWeeks,
  cpdMeasure,
  declarationsMeasure,
  payConfirmMeasure,
  reviewsMeasure,
  rtbMeasure,
  siteConfirmMeasure,
  takingsEntryMeasure,
  utilisationMeasure,
} from "../lib/one-to-one-measures-shared"
import { NO_BOOKSY_LABEL, NO_BOOKSY_REVIEWS_LABEL, utilisationSnapshotPointsFor } from "../lib/one-to-one-inputs-shared"
import { BOOKSY_REVIEW_SNAPSHOTS, type BooksyReviewSnapshot } from "../lib/rota/booksy-reviews-snapshot-shared"

const TODAY = "2026-12-21"
const weeks = completedWeeks(TODAY)

test("completed weeks end with last Saturday, oldest first", () => {
  assert.equal(weeks.at(-1), "2026-12-19")
  assert.equal(weeks.length, 26)
  assert.ok(weeks[0] < weeks[1])
})

test("reviews: one snapshot shows all-time total and week-on-week starts next week", () => {
  const m = reviewsMeasure("wendy", BOOKSY_REVIEW_SNAPSHOTS, NO_BOOKSY_REVIEWS_LABEL)
  assert.equal(m.state, "ok")
  assert.equal(m.lastWeek, null)
  assert.equal(m.wowNote, WOW_STARTS_NEXT_WEEK)
  assert.equal(m.thisWeek?.value, null)
  assert.match(m.running, /^310 reviews · avg 5\.00/)
  assert.equal(m.extra[0], "Last 90 days (22 Sep–21 Dec 2026): 47 reviews, avg 5.00")
  assert.match(m.note ?? "", /Current staff only/)
  const cosmin = reviewsMeasure("cosmin", BOOKSY_REVIEW_SNAPSHOTS, NO_BOOKSY_REVIEWS_LABEL)
  assert.match(cosmin.extra[0], /62 reviews, avg 5\.00 · all 5-star/)
})

test("reviews: Mario split matches the brief (58 at 4–5 star, not all 5-star)", () => {
  const m = reviewsMeasure("mario", BOOKSY_REVIEW_SNAPSHOTS, NO_BOOKSY_REVIEWS_LABEL)
  assert.match(m.running, /^234 reviews · avg 4\.94/)
  assert.match(m.extra[0], /58 reviews, avg 4\.98 · 58 at 4–5 star, 0 lower/)
})

test("reviews: a second snapshot gives new reviews this week and a change", () => {
  const first = BOOKSY_REVIEW_SNAPSHOTS[0]
  const bump = (s: BooksyReviewSnapshot, wk: string, add: number): BooksyReviewSnapshot => ({
    ...s,
    weekCommencing: wk,
    rows: s.rows.map((r) => (r.ref === "wendy" ? { ...r, totalReviews: (r.totalReviews ?? 0) + add } : r)),
  })
  const m = reviewsMeasure("wendy", [first, bump(first, "2026-12-28", 4), bump(first, "2027-01-04", 9)], NO_BOOKSY_REVIEWS_LABEL)
  assert.equal(m.thisWeek?.value, 5)
  assert.equal(m.lastWeek?.value, 4)
  assert.equal(m.change, 1)
  assert.match(m.running, /^319 reviews/)
})

test("Jake (apprentice): utilisation and reviews are apprentice/manual, RTB and takings n/a", () => {
  assert.deepEqual(utilisationSnapshotPointsFor(17), [])
  const u = utilisationMeasure([], NO_BOOKSY_LABEL, "")
  assert.equal(u.state, "not-applicable")
  assert.equal(u.reason, NO_BOOKSY_LABEL)
  const r = reviewsMeasure(null, BOOKSY_REVIEW_SNAPSHOTS, NO_BOOKSY_REVIEWS_LABEL)
  assert.equal(r.reason, "No Booksy reviews — apprentice/manual")
  assert.equal(rtbMeasure("apprentice", [], weeks, null).state, "not-applicable")
  assert.equal(takingsEntryMeasure({ expectedDays: 5, days: [], leaveDates: [] }, weeks, null, true).state, "not-applicable")
})

test("utilisation: one snapshot → this week and rolling average, no invented prior week", () => {
  const pts = utilisationSnapshotPointsFor(12)
  assert.equal(pts.length, 1)
  const m = utilisationMeasure(pts, NO_BOOKSY_LABEL, "")
  assert.equal(m.lastWeek, null)
  assert.equal(m.wowNote, WOW_STARTS_NEXT_WEEK)
  assert.ok(m.thisWeek?.value != null)
  assert.match(m.runningLabel, /Rolling average \(1 wk\)/)
})

test("RTB: paid share per week and cumulative, employed n/a", () => {
  const rows = [
    { weekEnding: "2026-12-12", due: 200, paid: true },
    { weekEnding: "2026-12-19", due: 150, paid: false },
  ]
  const m = rtbMeasure("self-employed", rows, weeks, null)
  assert.equal(m.thisWeek?.value, 0)
  assert.equal(m.lastWeek?.value, 100)
  assert.equal(m.change, -100)
  assert.match(m.running, /1 of 2 weeks \(50%\) · £350\.00 due/)
  assert.equal(rtbMeasure("employed", rows, weeks, null).state, "not-applicable")
  assert.equal(rtbMeasure("self-employed", [], weeks, null).state, "no-data")
})

test("site confirmations: on time vs late vs missing by Sat 18:00", () => {
  const m = siteConfirmMeasure(
    {
      sites: [{ siteId: 3, name: "Woodseats" }],
      takingWeeks: [
        { siteId: 3, weekEnding: "2026-12-05" },
        { siteId: 3, weekEnding: "2026-12-12" },
        { siteId: 3, weekEnding: "2026-12-19" },
      ],
      confirmations: [
        { siteId: 3, weekEnding: "2026-12-05", confirmedAt: new Date("2026-12-05T17:00:00Z") },
        { siteId: 3, weekEnding: "2026-12-12", confirmedAt: new Date("2026-12-14T10:00:00Z") },
      ],
    },
    weeks,
    null,
  )
  assert.equal(m.thisWeek?.detail, "0 of 1 on time, 1 missing")
  assert.equal(m.lastWeek?.detail, "0 of 1 on time, 1 late")
  assert.match(m.running, /1 of 3 \(33%\)/)
})

test("pay confirmation: no rows → No data yet; with rows → speed per side", () => {
  assert.equal(payConfirmMeasure(["2026-12-12"], [], weeks, null).state, "no-data")
  const m = payConfirmMeasure(
    ["2026-12-12", "2026-12-19"],
    [
      { weekEnding: "2026-12-12", side: "individual", confirmedAt: new Date("2026-12-15T09:00:00Z"), withdrawn: false },
      { weekEnding: "2026-12-12", side: "manager", confirmedAt: new Date("2026-12-16T09:00:00Z"), withdrawn: false },
    ],
    weeks,
    null,
  )
  assert.equal(m.lastWeek?.value, 100)
  assert.equal(m.thisWeek?.value, 0)
  assert.match(m.running, /1 of 2 weeks · avg speed individual 2\.0d, manager 3\.0d/)
})

test("daily takings: same-day %, late and missing days (leave excluded)", () => {
  const d = (date: string, at: string) => ({ date, createdAt: new Date(at) })
  const m = takingsEntryMeasure(
    {
      expectedDays: 5,
      days: [d("2026-12-15", "2026-12-15T19:00:00Z"), d("2026-12-16", "2026-12-17T09:00:00Z"), d("2026-12-17", "2026-12-17T20:00:00Z")],
      leaveDates: ["2026-12-18"],
    },
    weeks,
    null,
    false,
  )
  assert.equal(Math.round(m.thisWeek!.value!), 67)
  assert.equal(m.thisWeek?.detail, "2 same day, 1 late, 1 missing")
})

test("declarations: clean when no flags; open count otherwise", () => {
  assert.match(declarationsMeasure([], weeks, null).running, /^Clean/)
  const m = declarationsMeasure(
    [
      { raisedOn: "2026-12-16", open: true, resolvedOn: null, kind: "compliance" },
      { raisedOn: "2026-12-01", open: false, resolvedOn: "2026-12-10", kind: "pay-dispute" },
    ],
    weeks,
    null,
  )
  assert.equal(m.thisWeek?.value, 1)
  assert.match(m.running, /^1 open/)
  assert.match(m.extra[0], /Disputes: 1 \(0 open\)/)
})

test("cadence: not-yet-due items are not scored", () => {
  const m = cadenceMeasure([{ kind: "decision", title: "x", due: "2026-12-24", doneAt: null }], weeks, TODAY, null)
  assert.equal(m.state, "no-data")
  assert.match(m.extra[0], /1 not yet due \(next 24 Dec 2026\)/)
  const done = cadenceMeasure([{ kind: "decision", title: "x", due: "2026-12-24", doneAt: new Date("2026-12-21T18:00:00Z") }], weeks, TODAY, null)
  assert.match(done.running, /1 of 1 \(100%\)/)
})

test("CPD: no items → No data yet, never zero-filled", () => {
  const m = cpdMeasure({ planInPlace: true, items: [] }, weeks, TODAY, null)
  assert.equal(m.state, "no-data")
  assert.match(m.reason ?? "", /^No data yet/)
})

test("trend vs previous 1-2-1 uses the week of that 1-2-1", () => {
  const rows = [
    { weekEnding: "2026-11-28", due: 100, paid: false },
    { weekEnding: "2026-12-19", due: 100, paid: true },
  ]
  const m = rtbMeasure("self-employed", rows, weeks, "2026-11-25")
  assert.deepEqual(m.sinceLastOneToOne, { date: "2026-11-25", then: "0%", now: "100%", change: 100 })
})
