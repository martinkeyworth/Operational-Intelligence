import { test } from "node:test"
import assert from "node:assert/strict"
import {
  averageWeeklyEarnings,
  needsFitNote,
  priceSspWeek,
  sspRuleInForce,
  weeklySsp,
  type SspRule,
} from "@/lib/ssp-shared"

const rows = [
  { effectiveFrom: "2025-04-06", weeklyRate: "118.75", awePercent: 100, waitingDays: 3, lowerEarningsLimit: "125.00", maxWeeks: 28, aweWeeks: 8, createdAt: new Date("2025-03-01") },
  { effectiveFrom: "2026-04-06", weeklyRate: "123.25", awePercent: 80, waitingDays: 0, lowerEarningsLimit: null, maxWeeks: 28, aweWeeks: 8, createdAt: new Date("2026-03-01") },
]
const rule2026 = sspRuleInForce(rows, "2026-11-02") as SspRule

test("rule in force follows the effective date", () => {
  assert.equal(sspRuleInForce(rows, "2026-04-05")?.waitingDays, 3)
  assert.equal(rule2026.waitingDays, 0)
  assert.equal(rule2026.lowerEarningsLimit, null)
  assert.equal(sspRuleInForce(rows, "2024-01-01"), null)
})

test("weekly SSP is the lower of the flat rate and 80% of AWE", () => {
  assert.equal(weeklySsp(rule2026, 300), 123.25)
  assert.equal(weeklySsp(rule2026, 100), 80)
  assert.equal(weeklySsp(rule2026, null), null)
})

test("AWE averages the earlier weeks only up to the configured count", () => {
  assert.equal(averageWeeklyEarnings([200, 100, 300, 300, 300, 300, 300, 300, 999], 8), 262.5)
  assert.equal(averageWeeklyEarnings([], 8), null)
})

test("day-one SSP: daily rate = weekly / qualifying days, non-rostered days unpaid", () => {
  const res = priceSspWeek({
    days: [
      { date: "2026-11-02", qualifying: true, confirmed: true },
      { date: "2026-11-03", qualifying: false, confirmed: true },
      { date: "2026-11-04", qualifying: true, confirmed: true },
    ],
    rule: rule2026,
    awe: 400,
    qualifyingDaysPerWeek: 5,
    priorQualifyingInPiw: 0,
    priorPaidDays: 0,
  })
  assert.deepEqual(res.map((r) => r.status), ["ssp", "not-qualifying", "ssp"])
  assert.equal(res[0].amount, 24.65)
})

test("unconfirmed sickness is unpaid until a manager confirms", () => {
  const [r] = priceSspWeek({
    days: [{ date: "2026-11-02", qualifying: true, confirmed: false }],
    rule: rule2026, awe: 400, qualifyingDaysPerWeek: 5, priorQualifyingInPiw: 0, priorPaidDays: 0,
  })
  assert.equal(r.status, "unconfirmed")
  assert.equal(r.amount, 0)
})

test("old rules still apply waiting days and the LEL", () => {
  const old = sspRuleInForce(rows, "2025-06-02") as SspRule
  const days = ["2025-06-02", "2025-06-03", "2025-06-04", "2025-06-05"].map((date) => ({ date, qualifying: true, confirmed: true }))
  const res = priceSspWeek({ days, rule: old, awe: 400, qualifyingDaysPerWeek: 4, priorQualifyingInPiw: 0, priorPaidDays: 0 })
  assert.deepEqual(res.map((r) => r.status), ["waiting", "waiting", "waiting", "ssp"])
  const low = priceSspWeek({ days, rule: old, awe: 100, qualifyingDaysPerWeek: 4, priorQualifyingInPiw: 3, priorPaidDays: 0 })
  assert.ok(low.every((r) => r.status === "below-lel"))
})

test("SSP stops after the maximum weeks", () => {
  const res = priceSspWeek({
    days: [
      { date: "2027-05-03", qualifying: true, confirmed: true },
      { date: "2027-05-04", qualifying: true, confirmed: true },
    ],
    rule: rule2026, awe: 400, qualifyingDaysPerWeek: 5, priorQualifyingInPiw: 139, priorPaidDays: 139,
  })
  assert.deepEqual(res.map((r) => r.status), ["ssp", "exhausted"])
})

test("no rule means the day can't be priced", () => {
  const [r] = priceSspWeek({
    days: [{ date: "2024-01-02", qualifying: true, confirmed: true }],
    rule: null, awe: 400, qualifyingDaysPerWeek: 5, priorQualifyingInPiw: 0, priorPaidDays: 0,
  })
  assert.equal(r.status, "no-rule")
})

test("fit note needed over 7 calendar days", () => {
  assert.equal(needsFitNote("2026-11-02", "2026-11-08", "self-cert"), false)
  assert.equal(needsFitNote("2026-11-02", "2026-11-09", "self-cert"), true)
  assert.equal(needsFitNote("2026-11-02", "2026-11-09", "fit-note"), false)
})
