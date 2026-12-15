import { test } from "node:test"
import assert from "node:assert/strict"
import { bandFor } from "@/lib/pay-shared"
import { checkMinimumWage, type WageLine } from "@/lib/wages-shared"

const rates = [
  { band: "21plus", hourlyRate: "12.71", effectiveFrom: "2026-04-01", createdAt: new Date("2026-03-01") },
  { band: "18to20", hourlyRate: "10.85", effectiveFrom: "2026-04-01", createdAt: new Date("2026-03-01") },
  { band: "under18", hourlyRate: "8.00", effectiveFrom: "2026-04-01", createdAt: new Date("2026-03-01") },
  { band: "apprentice", hourlyRate: "8.00", effectiveFrom: "2026-04-01", createdAt: new Date("2026-03-01") },
]

const line = (date: string, hourlyRate: number | null = 8.5): WageLine => ({
  date,
  kind: "worked",
  paidMins: 480,
  hourlyRate,
  amount: hourlyRate == null ? null : (480 / 60) * hourlyRate,
  band: null,
  minimumRate: null,
  below: false,
})

test("apprentice under 19 gets the apprentice band", () => {
  const r = bandFor({ dateOfBirth: "2009-06-01", isApprentice: true, apprenticeStartDate: "2026-09-01" }, "2026-12-01")
  assert.equal(r.band, "apprentice")
  assert.match(r.reason, /under 19/)
})

test("apprentice aged 19+ in first year gets the apprentice band", () => {
  const r = bandFor({ dateOfBirth: "2005-01-01", isApprentice: true, apprenticeStartDate: "2026-06-01" }, "2026-12-01")
  assert.equal(r.band, "apprentice")
  assert.match(r.reason, /first year/)
})

test("apprentice aged 19+ past first year falls back to age band", () => {
  const r = bandFor({ dateOfBirth: "2005-01-01", isApprentice: true, apprenticeStartDate: "2025-01-01" }, "2026-12-01")
  assert.equal(r.band, "21plus")
  const r2 = bandFor({ dateOfBirth: "2006-06-01", isApprentice: true, apprenticeStartDate: "2025-01-01" }, "2026-12-01")
  assert.equal(r2.band, "18to20")
})

test("apprentice aged 19+ without start date asks for it", () => {
  const r = bandFor({ dateOfBirth: "2005-01-01", isApprentice: true, apprenticeStartDate: null }, "2026-12-01")
  assert.equal(r.band, null)
  assert.equal(r.missing, "apprenticeship start date")
})

test("regression: a confirmed week's stale 'No minimum wage' snapshot is re-checked correctly", () => {
  // A week priced before the apprentice rate existed was stored with this issue.
  const stale = [{ ...line("2026-12-07"), band: "apprentice" as const }]
  const result = checkMinimumWage(
    stale,
    { dateOfBirth: "2009-06-01", isApprentice: true, apprenticeStartDate: "2026-09-01" },
    rates,
  )
  assert.equal(result.lines[0].minimumRate, 8)
  assert.equal(result.lines[0].band, "apprentice")
  assert.ok(!result.issues.some((i) => i.includes("No minimum wage")), result.issues.join("; "))
  assert.equal(result.belowMinimum, false)
  // Hours, rate and amount are never changed by the check.
  assert.equal(result.lines[0].paidMins, 480)
  assert.equal(result.lines[0].hourlyRate, 8.5)
  assert.equal(result.lines[0].amount, 68)
})

test("days before the band's effective date are flagged, from it are not", () => {
  const p = { dateOfBirth: "2009-06-01", isApprentice: true, apprenticeStartDate: "2026-01-01" }
  assert.ok(checkMinimumWage([line("2026-03-31")], p, rates).issues.some((i) => i.includes("No minimum wage")))
  assert.equal(checkMinimumWage([line("2026-04-01")], p, rates).issues.length, 0)
})

test("below-minimum rate is detected", () => {
  const r = checkMinimumWage(
    [line("2026-12-07", 7.5)],
    { dateOfBirth: "2009-06-01", isApprentice: true, apprenticeStartDate: "2026-09-01" },
    rates,
  )
  assert.equal(r.belowMinimum, true)
})
