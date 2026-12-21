import { test } from "node:test"
import assert from "node:assert/strict"
import { allBarberUtilisation } from "../lib/rota/booksy-snapshot-21dec-shared"
import {
  NO_BOOKSY_LABEL,
  SNAPSHOT_PERSON_BARBER_ID,
  cpdProgressInput,
  utilisationInputFor,
} from "../lib/one-to-one-inputs-shared"

const pct = (barberId: number, siteId: number) => {
  const u = utilisationInputFor(barberId)
  assert.equal(u.kind, "booksy")
  return u.kind === "booksy" ? u.rows.find((r) => r.siteId === siteId)?.utilisationPct : undefined
}

test("figures match the loop-back page for w/c 21 Dec 2026", () => {
  assert.equal(pct(2, 1), 98.5) // Mario Soresby
  assert.equal(pct(3, 1), 101.2) // Ravi Soresby
  assert.equal(pct(10, 3), 8.9) // Logan Woodseats
})

test("every mapped person's rows are identical to allBarberUtilisation", () => {
  const all = allBarberUtilisation()
  for (const [ref, id] of Object.entries(SNAPSHOT_PERSON_BARBER_ID)) {
    const u = utilisationInputFor(id)
    const expected = all.filter((r) => r.ref === ref)
    if (expected.length === 0) {
      assert.equal(u.kind, "none")
      continue
    }
    assert.equal(u.kind, "booksy")
    if (u.kind !== "booksy") continue
    assert.deepEqual(
      u.rows.map((r) => [r.siteId, r.utilisationPct, r.occupiedMinutes, r.availableMinutes, r.reservationMinutes]),
      expected.map((r) => [r.siteId, r.utilisationPct, r.occupiedMinutes, r.availableMinutes, r.reservationMinutes]),
    )
  }
})

test("apprentice (Jake) has no Booksy utilisation, never blank or zero", () => {
  const u = utilisationInputFor(17)
  assert.equal(u.kind, "none")
  assert.equal(u.kind === "none" && u.label, NO_BOOKSY_LABEL)
})

test("utilisation input carries no hire call", () => {
  const u = utilisationInputFor(3)
  assert.ok(!("hireCall" in u))
  assert.match(u.note, /never triggers a hire call/)
})

test("CPD progress: plan, review, delivered vs outstanding, chases", () => {
  const out = cpdProgressInput({
    plan: { planId: 1, targetRole: "Senior Barber", lastReviewedAt: new Date("2026-11-03T10:00:00Z") },
    items: [
      { status: "complete", targetDate: null, title: "A" },
      { status: "planned", targetDate: "2026-12-01", title: "B" },
      { status: "in_progress", targetDate: "2027-01-10", title: "C" },
    ],
    chases: [
      { ref: "cpd:review:2:2026-12", type: "plan-review-overdue", detail: "Last reviewed 2026-11-03", firstChaseAt: new Date("2026-12-21T19:20:00Z"), lastChaseAt: new Date("2026-12-21T19:20:00Z"), lastEscalationAt: null },
      { ref: "cpd:action:9", type: "action-overdue", detail: "never chased", firstChaseAt: null, lastChaseAt: null, lastEscalationAt: null },
    ],
    today: "2026-12-21",
  })
  assert.equal(out.planStatus, "in-place")
  assert.equal(out.lastReviewedOn, "2026-11-03")
  assert.equal(out.delivered, 1)
  assert.equal(out.outstanding, 2)
  assert.equal(out.overdue, 1)
  assert.equal(out.chases.length, 1)
  assert.equal(out.chases[0].firstChasedOn, "2026-12-21")
})

test("CPD progress: no plan → missing", () => {
  const out = cpdProgressInput({ plan: null, items: [], chases: [], today: "2026-12-21" })
  assert.equal(out.planStatus, "missing")
  assert.equal(out.lastReviewedOn, null)
})

import { NO_BOOKSY_REVIEWS_LABEL, reviewInputFor } from "../lib/one-to-one-inputs-shared"
import { BOOKSY_REVIEW_SNAPSHOT, type BooksyReviewSnapshotRow } from "../lib/rota/booksy-reviews-snapshot-shared"

const row = (over: Partial<BooksyReviewSnapshotRow>): BooksyReviewSnapshotRow => ({
  ref: "mario", siteId: 1, rating: 4.9, totalReviews: 120, periodLabel: "All-time totals as shown in Booksy Biz",
  periodReviewCount: null, periodRating: null, starSplit: null, themes: [], readOn: "2026-12-21", source: "Booksy Biz", ...over,
})

test("reviews: apprentice Jake has no Booksy profile", () => {
  const r = reviewInputFor(17)
  assert.equal(r.kind, "none")
  assert.equal(r.kind === "none" && r.label, NO_BOOKSY_REVIEWS_LABEL)
  assert.equal(NO_BOOKSY_REVIEWS_LABEL, "No Booksy reviews — apprentice/manual")
})

test("reviews: live snapshot holds the 9 supplied current-staff rows; profiled barber reads them", () => {
  assert.equal(BOOKSY_REVIEW_SNAPSHOT.length, 9)
  const r = reviewInputFor(2)
  assert.equal(r.kind, "booksy")
  const empty = reviewInputFor(2, [])
  assert.equal(empty.kind, "not-supplied")
  assert.deepEqual(empty.kind === "not-supplied" && empty.sites, ["Soresby"])
})

test("reviews: totals only stay totals only (no period/trend made up)", () => {
  const r = reviewInputFor(2, [row({})])
  assert.equal(r.kind, "booksy")
  if (r.kind !== "booksy") return
  assert.equal(r.rows[0].periodReviewCount, null)
  assert.equal(r.rows[0].starSplit, null)
  assert.equal(r.rows[0].totalReviews, 120)
})

test("reviews: matched to the person's own profile site only", () => {
  const r = reviewInputFor(2, [row({ siteId: 3 }), row({ ref: "ravi", siteId: 1 })])
  assert.equal(r.kind, "not-supplied") // Mario has no Woodseats profile; Ravi's row never leaks
  const ok = reviewInputFor(2, [row({ periodReviewCount: 6, starSplit: { fourToFive: 5, threeOrLower: 1 } })])
  assert.equal(ok.kind === "booksy" && ok.rows[0].starSplit?.fourToFive, 5)
})
