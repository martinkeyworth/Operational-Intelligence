import { test } from "node:test"
import assert from "node:assert/strict"
import {
  UTILISATION_THRESHOLDS,
  barberUtilisation,
  computeUtilisation,
  siteUtilisationFromTotals,
} from "../lib/utilisation"
import * as booksyRota from "../lib/rota/booksy-rota-shared"
import { BOOKSY_AS_OF, BOOKSY_IS_LIVE, BOOKSY_SNAPSHOT_LABEL } from "../lib/rota/booksy-snapshot-21dec-shared"

test("utilisation = (booked + Time Reservations) / available", () => {
  const u = computeUtilisation({ availableMinutes: 600, bookedMinutes: 300, reservationMinutes: 120 })
  assert.equal(u.occupiedMinutes, 420)
  assert.equal(u.utilisationPct, 70)
  assert.equal(u.overHundred, false)
  assert.equal(u.band, "below-watch")
})

test("Time Reservations count in full and can move a shop into hire call", () => {
  const without = computeUtilisation({ availableMinutes: 1000, bookedMinutes: 700, reservationMinutes: 0 })
  const withTr = computeUtilisation({ availableMinutes: 1000, bookedMinutes: 700, reservationMinutes: 100 })
  assert.equal(without.band, "below-watch")
  assert.equal(withTr.utilisationPct, 80)
  assert.equal(withTr.band, "hire-call")
})

test("watch at 75%, hire call at 80% (boundaries inclusive)", () => {
  assert.equal(UTILISATION_THRESHOLDS.watchPct, 75)
  assert.equal(UTILISATION_THRESHOLDS.hireCallPct, 80)
  assert.equal(computeUtilisation({ availableMinutes: 100, bookedMinutes: 74, reservationMinutes: 0 }).band, "below-watch")
  assert.equal(computeUtilisation({ availableMinutes: 100, bookedMinutes: 75, reservationMinutes: 0 }).band, "watch")
  assert.equal(computeUtilisation({ availableMinutes: 100, bookedMinutes: 79, reservationMinutes: 0 }).band, "watch")
  assert.equal(computeUtilisation({ availableMinutes: 100, bookedMinutes: 80, reservationMinutes: 0 }).band, "hire-call")
})

test("over 100% is uncapped and flagged", () => {
  const u = computeUtilisation({ availableMinutes: 600, bookedMinutes: 600, reservationMinutes: 900 })
  assert.equal(u.utilisationPct, 250)
  assert.equal(u.overHundred, true)
  const b = barberUtilisation({ ref: "x", name: "X", siteId: 1, availableMinutes: 60, bookedMinutes: 90, appointments: 3, reservationMinutes: 0 })
  assert.equal(b.utilisationPct, 150)
  assert.equal(b.overHundred, true)
})

test("no available time is never shown as 0% or 100%", () => {
  const u = computeUtilisation({ availableMinutes: 0, bookedMinutes: 0, reservationMinutes: 0 })
  assert.equal(u.utilisationPct, null)
  assert.equal(u.band, "missing")
  const missing = computeUtilisation({ availableMinutes: 600, bookedMinutes: null, reservationMinutes: null })
  assert.equal(missing.utilisationPct, null)
  assert.equal(missing.band, "missing")
})

test("shop-wide figure: Soresby 21 Dec = 139h30 / 153h55 = 90.6% hire call", () => {
  const s = siteUtilisationFromTotals({
    siteId: 1, siteName: "Soresby", weekCommencing: "2026-12-21",
    availableMinutes: 153 * 60 + 55, bookedMinutes: 103 * 60 + 25, reservationMinutes: 36 * 60 + 5, refs: [],
  })
  assert.equal(s.utilisationPct, 90.6)
  assert.equal(s.band, "hire-call")
})

test("Booksy module uses the single lib/utilisation implementation", () => {
  assert.equal(booksyRota.barberUtilisation, barberUtilisation)
  assert.equal(booksyRota.UTILISATION_THRESHOLDS, UTILISATION_THRESHOLDS)
})

test("Booksy figures are labelled as a dated snapshot, never live", () => {
  assert.equal(BOOKSY_IS_LIVE, false)
  assert.match(BOOKSY_AS_OF, /as of 21 Dec 2026/)
  assert.match(BOOKSY_SNAPSHOT_LABEL, /as of 21 Dec 2026 \(snapshot, not live\)/)
})
