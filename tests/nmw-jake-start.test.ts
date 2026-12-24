import { test } from "node:test"
import assert from "node:assert/strict"
import { nmwBasis } from "../lib/nmw/nmw-shared"
import { STATED_PERIODS } from "../lib/nmw/history-shared"

const jake = { dateOfBirth: "2007-08-23", isApprentice: true, apprenticeStartDate: "2026-10-20" }

test("w/e 24 Oct: week began 18 Oct, first worked day 20 Oct = start → apprentice rate", () => {
  const b = nmwBasis(jake, "2026-10-18", "2026-10-20")
  assert.equal(b.basisDate, "2026-10-20")
  assert.equal(b.band, "apprentice")
  assert.equal(b.rate, 8)
})

test("w/e 31 Oct: apprentice rate from the period start", () => {
  const b = nmwBasis(jake, "2026-10-25", "2026-10-20")
  assert.equal(b.basisDate, "2026-10-25")
  assert.equal(b.band, "apprentice")
  assert.equal(b.rate, 8)
})

test("the old 26 Oct start would still put both weeks on the 18–20 age rate", () => {
  const old = { ...jake, apprenticeStartDate: "2026-10-26" }
  assert.equal(nmwBasis(old, "2026-10-18", "2026-10-20").band, "18to20")
  assert.equal(nmwBasis(old, "2026-10-25", "2026-10-20").band, "18to20")
})

test("stated period records Luke's confirmed start and the answered question", () => {
  const p = STATED_PERIODS.find((s) => s.key === "jake-current")!
  assert.equal(p.periodFrom, "2026-10-20")
  assert.match(p.source, /Luke Dilly \(HR\), confirmed 24 Dec 2026/)
  assert.doesNotMatch(p.note ?? "", /HR to confirm/)
  assert.match(p.note ?? "", /26 Oct 2026/)
})
