import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  canAdvance,
  chargeFor,
  finalPayCalc,
  policeRoutingForSite,
  routeActions,
  routeFor,
  statutoryNoticeWeeks,
  termsInForce,
  validateReference,
  type ContractTerms,
} from "../lib/breach-routes-shared"
import { breachEligible, isBreachExcludedEmail } from "../lib/breach-shared"

const terms = (over: Partial<ContractTerms> = {}): ContractTerms => ({
  id: 1,
  effectiveFrom: "2026-01-01",
  noticePeriodDays: null,
  terminationClause: null,
  immediateTerminationUnpaidFees: false,
  interest: null,
  deductionsClause: null,
  sourceNote: "Chair rental agreement cl. 9",
  recordedByName: "Luke",
  ...over,
})

test("fraud → police; non-fraud splits on evidenced employment type", () => {
  assert.deepEqual(routeFor("fraud", "unevidenced"), { ok: true, route: "police" })
  assert.deepEqual(routeFor("non-fraud", "employed"), { ok: true, route: "termination-employed" })
  assert.deepEqual(routeFor("non-fraud", "self-employed"), { ok: true, route: "termination-self-employed" })
  assert.equal(routeFor("non-fraud", "unevidenced").ok, false)
})

test("site → police force: Chesterfield sites Derbyshire, Woodseats South Yorkshire, unknown flagged", () => {
  assert.equal(policeRoutingForSite({ name: "LTZ Soresby" }).force?.key, "derbyshire")
  assert.equal(policeRoutingForSite({ name: "F.AF Cavendish" }).force?.key, "derbyshire")
  assert.equal(policeRoutingForSite({ name: "LTZ Woodseats" }).force?.key, "south-yorkshire")
  const none = policeRoutingForSite({ name: "LTZ Training Academy" })
  assert.equal(none.force, null)
  assert.ok(none.gaps.length > 0)
})

test("status flow only moves forward one step", () => {
  assert.ok(canAdvance("police", "pack-ready", "submitted"))
  assert.ok(canAdvance("police", "submitted", "reference-recorded"))
  assert.ok(!canAdvance("police", "pack-ready", "reference-recorded"))
  assert.ok(!canAdvance("police", "submitted", "pack-ready"))
  assert.ok(canAdvance("termination-employed", "drafted", "issued"))
  assert.ok(!canAdvance("termination-employed", "issued", "drafted"))
})

test("police reference is required and bounded", () => {
  assert.equal(validateReference("").ok, false)
  assert.equal(validateReference("x".repeat(61)).ok, false)
  assert.deepEqual(validateReference("  NFRC261201234 "), { ok: true, value: "NFRC261201234" })
})

test("charge: app default 10% only when no contract terms; labelled either way", () => {
  const d = chargeFor(50_000, null, "2026-12-01", "2026-12-23")
  assert.equal(d.pence, 5_000)
  assert.equal(d.basis, "app-default")
  assert.match(d.label, /app default/)
  const fixed = chargeFor(50_000, terms({ interest: { basis: "fixed-percent", percent: 5 } }), "2026-12-01", "2026-12-23")
  assert.equal(fixed.pence, 2_500)
  assert.equal(fixed.basis, "contract")
})

test("charge: contract interest over base accrues daily only after the grace days", () => {
  const t = terms({ interest: { basis: "annual-over-base", percent: 4, baseRateLabel: "base rate", baseRatePercent: 4, afterDays: 21 } })
  assert.equal(chargeFor(100_000, t, "2026-12-01", "2026-12-20").pence, 0)
  // 8% a year on £1,000 for 365 days after the 21-day grace = £80
  assert.equal(chargeFor(100_000, t, "2026-01-01", "2027-01-22").pence, 8_000)
})

test("terms in force = latest effective on or before the date", () => {
  const rows = [terms({ id: 1, effectiveFrom: "2026-01-01" }), terms({ id: 2, effectiveFrom: "2026-06-01" }), terms({ id: 3, effectiveFrom: "2027-01-01" })]
  assert.equal(termsInForce(rows, "2026-12-23")?.id, 2)
  assert.equal(termsInForce(rows, "2025-12-31"), null)
})

test("statutory notice: <1 month none, <2 years 1 week, then 1 week per year capped at 12", () => {
  assert.equal(statutoryNoticeWeeks(null, "2026-12-23"), null)
  assert.equal(statutoryNoticeWeeks("2026-12-10", "2026-12-23"), 0)
  assert.equal(statutoryNoticeWeeks("2025-06-01", "2026-12-23"), 1)
  assert.equal(statutoryNoticeWeeks("2021-01-01", "2026-12-23"), 5)
  assert.equal(statutoryNoticeWeeks("2000-01-01", "2026-12-23"), 12)
})

test("final pay: itemised, breach balance NOT deducted without a deductions clause", () => {
  const base = {
    terminationDate: "2026-12-23",
    employedFrom: "2026-10-20",
    hourlyRatePence: 800,
    contractedWeeklyHours: 16,
    wagesOwed: [{ weekEnding: "2026-12-19", owedPence: 12_800 }],
    holidayRemainingHours: 10,
    holidayRatePence: null,
    openSickness: false,
    terms: null,
    breachBalancePence: 5_000,
  }
  const r = finalPayCalc(base)
  // 128 wages + 80 holiday + 128 notice (1 week × 16h × £8); breach not deducted
  assert.equal(r.totalPence, 12_800 + 8_000 + 12_800)
  assert.equal(r.noticeWeeks, 1)
  const ded = r.lines.find((l) => l.kind === "deduction")
  assert.equal(ded?.pence, 0)
  const withClause = finalPayCalc({ ...base, terms: terms({ deductionsClause: "cl. 12 deductions authorised" }) })
  assert.equal(withClause.totalPence, r.totalPence - 5_000)
})

test("final pay flags gaps instead of inventing figures", () => {
  const r = finalPayCalc({
    terminationDate: "2026-12-23",
    employedFrom: null,
    hourlyRatePence: null,
    contractedWeeklyHours: null,
    wagesOwed: [],
    holidayRemainingHours: null,
    holidayRatePence: null,
    openSickness: true,
    terms: null,
    breachBalancePence: 0,
  })
  assert.ok(r.gaps.length >= 3)
  assert.equal(r.noticeWeeks, null)
})

test("route actions: owned by Luke + Cosmin, escalate to Cosmin, never mention sending", () => {
  for (const route of ["police", "termination-employed", "termination-self-employed"] as const) {
    const specs = routeActions(route, { ref: "BR-1", personName: "Test", placedOn: "2026-12-23", barberId: 1, forceName: "Derbyshire Police" })
    assert.ok(specs.length >= 1)
    for (const s of specs) {
      assert.equal(s.dueDate, "2026-12-30")
      assert.match(s.description, /Luke \(HR\) \+ Cosmin \(COO\)/)
      assert.match(s.description, /never Martin/)
      assert.ok(s.key.startsWith("breach-route:BR-1:"))
    }
  }
  const keys = routeActions("termination-employed", { ref: "BR-1", personName: "T", placedOn: "2026-12-23", barberId: 1, forceName: null }).map((s) => s.key)
  assert.equal(new Set(keys).size, keys.length)
})

test("CEO stays excluded from breach", () => {
  assert.ok(isBreachExcludedEmail("martin@lessthanzerobarbers.com"))
  assert.deepEqual(breachEligible([{ barberId: 14 }, { barberId: 17 }], new Set([14])), [{ barberId: 17 }])
})

test("breach route code never sends email, posts, or calls external services", () => {
  for (const f of ["lib/breach-routes.ts", "lib/breach-routes-shared.ts", "app/hr/breach-actions.ts"]) {
    const src = readFileSync(f, "utf8")
    assert.doesNotMatch(src, /sendEmail|@\/lib\/email|resend|nodemailer|fetch\(|google-chat|chatDm/i, f)
  }
})
