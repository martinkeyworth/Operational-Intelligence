import { test } from "node:test"
import assert from "node:assert/strict"
import {
  annualEntitlement,
  balanceAtRisk,
  checkBooking,
  closeYear,
  contractedDaysFrom,
  DEFAULT_HOLIDAY_POLICY,
  holidayBalance,
  holidayDailyRate,
  monthsEmployed,
  type BookingDay,
  type HolidayBalanceInput,
} from "@/lib/holiday-shared"
import {
  priceSspWeek,
  resolveQualifyingDay,
  resolveQualifyingWeek,
  sspDailyRate,
  sspRuleInForce,
  weeklySsp,
  type QualifyingContext,
  type SspRule,
} from "@/lib/ssp-shared"
import { defaultPaymentAmount, doublePaidDates, zeroSspDays } from "@/lib/wages-shared"

// Jake (barber 17): started 20 Oct 2026, 4 days / 16h a week (Tue, Thu, Fri, Sat).
// His first rota pattern took effect 11 Dec, so the w/e 12 Dec hours sheet had
// no shift on Tue 8 or Thu 10 Dec (the day he was off sick).
const jakeFirstPatternMins = [0, 0, 150, 0, 150, 150, 420]
const jakeWeek = [
  { date: "2026-12-06", rotaPaidMins: 0 },
  { date: "2026-12-07", rotaPaidMins: 0 },
  { date: "2026-12-08", rotaPaidMins: 0 },
  { date: "2026-12-09", rotaPaidMins: 0 },
  { date: "2026-12-10", rotaPaidMins: 0 },
  { date: "2026-12-11", rotaPaidMins: 150 },
  { date: "2026-12-12", rotaPaidMins: 420 },
]
const jakeCtx: QualifyingContext = {
  liveRotaMins: Object.fromEntries(jakeWeek.map((d) => [d.date, d.date >= "2026-12-11" ? d.rotaPaidMins : null])),
  firstPatternMins: jakeFirstPatternMins,
  historyWeekdays: [],
}

const sspRows = [
  { effectiveFrom: "2026-04-06", weeklyRate: "123.25", awePercent: 80, waitingDays: 0, lowerEarningsLimit: null, maxWeeks: 28, aweWeeks: 8, createdAt: new Date("2026-03-01") },
]
const rule = sspRuleInForce(sspRows, "2026-12-10") as SspRule

test("Jake: Thu 10 Dec is a qualifying day from his first rota pattern", () => {
  const r = resolveQualifyingDay({ date: "2026-12-10", rotaPaidMins: 0 }, jakeCtx)
  assert.deepEqual(r, { qualifying: true, source: "first-rota-pattern" })
})

test("Jake: the week has 4 qualifying days, not the 2 the snapshot showed", () => {
  const { count, byDate } = resolveQualifyingWeek(jakeWeek, jakeCtx)
  assert.equal(count, 4)
  assert.equal(byDate.get("2026-12-11")?.source, "hours-sheet")
  assert.equal(byDate.get("2026-12-09")?.qualifying, false)
})

test("Jake: confirmed sick qualifying day now pays SSP (was £0)", () => {
  const [day] = priceSspWeek({
    days: [{ date: "2026-12-10", qualifying: true, confirmed: true }],
    rule,
    awe: 100,
    qualifyingDaysPerWeek: 4,
    priorQualifyingInPiw: 0,
    priorPaidDays: 0,
  })
  assert.equal(day.status, "ssp")
  assert.equal(day.amount, sspDailyRate(weeklySsp(rule, 100) as number, 4))
  assert.ok(day.amount > 0)
})

test("a live rota showing a day off is not overridden by older sources", () => {
  const ctx: QualifyingContext = { liveRotaMins: { "2026-12-10": 0 }, firstPatternMins: jakeFirstPatternMins, historyWeekdays: [4] }
  assert.equal(resolveQualifyingDay({ date: "2026-12-10", rotaPaidMins: 0 }, ctx).qualifying, false)
})

test("no rota at all falls back to recent worked weekdays", () => {
  const ctx: QualifyingContext = { liveRotaMins: {}, firstPatternMins: null, historyWeekdays: [4] }
  assert.deepEqual(resolveQualifyingDay({ date: "2026-12-10", rotaPaidMins: 0 }, ctx), {
    qualifying: true,
    source: "worked-history",
  })
})

test("zero-SSP sick days are surfaced for compliance", () => {
  const found = zeroSspDays([
    { date: "2026-12-10", kind: "ssp", amount: 0, sspStatus: "no-earnings", qualifyingSource: "first-rota-pattern" },
    { date: "2026-12-11", kind: "ssp", amount: 0, sspStatus: "not-qualifying", qualifyingSource: null },
  ] as never)
  assert.deepEqual(found.map((f) => f.date), ["2026-12-10"])
})

test("a day paid as both holiday and SSP is caught", () => {
  assert.deepEqual(
    doublePaidDates([
      { date: "2026-12-10", kind: "holiday", amount: 20 },
      { date: "2026-12-10", kind: "ssp", amount: 15 },
      { date: "2026-12-11", kind: "worked", amount: 20 },
    ] as never),
    ["2026-12-10"],
  )
})

test("payment default covers worked + holiday + SSP less paid", () => {
  const lines = [
    { kind: "worked", amount: 100 },
    { kind: "holiday", amount: 20 },
    { kind: "ssp", amount: 8.91 },
  ]
  assert.equal(defaultPaymentAmount(lines as never, 104), 24.91)
})

// ---- Holiday entitlement -------------------------------------------------

const jakeContracted = contractedDaysFrom(4, 4)

function jakeInput(asOf: string, bookedDays: BookingDay[] = []): HolidayBalanceInput {
  return {
    year: 2026,
    asOf,
    employedFrom: "2026-10-20",
    leavingDate: null,
    contracted: jakeContracted,
    contractedHours: 16,
    hoursPerDay: 4,
    carriedInDays: 0,
    bookedDays,
    workedHoursInYear: 0,
  }
}

test("annual entitlement is 5.6 weeks pro-rata, capped at 28 days", () => {
  assert.deepEqual(annualEntitlement(4, 16), { days: 22.4, hours: 89.6 })
  assert.equal(annualEntitlement(6, 40).days, 28)
  assert.deepEqual(annualEntitlement(null, 16), { days: null, hours: null })
})

test("part months count by calendar day", () => {
  assert.equal(monthsEmployed(2026, "2026-10-20", null, "2026-12-31"), 2.3871)
  assert.equal(monthsEmployed(2026, "2026-10-20", null, "2026-12-16"), 1.9032)
})

test("Jake: 4.46 days for 2026, 3.55 accrued at 16 Dec", () => {
  const now = holidayBalance(jakeInput("2026-12-16"))
  assert.equal(now.yearEntitlementDays, 4.4559)
  assert.equal(now.accruedDays, 3.5526)
  assert.equal(now.takenDays, 0)
  assert.equal(now.remainingAccruedDays, 3.5526)
})

test("contracted days fall back to the rota with a flagged assumption", () => {
  const c = contractedDaysFrom(null, 4)
  assert.equal(c.source, "rota")
  assert.ok(c.assumption)
  assert.equal(contractedDaysFrom(null, null).days, null)
})

test("only rostered (deducted) days count against the balance", () => {
  const b = holidayBalance(
    jakeInput("2026-12-16", [
      { date: "2026-12-08", status: "Approved", deducted: true },
      { date: "2026-12-09", status: "Approved", deducted: false },
      { date: "2026-12-19", status: "Approved", deducted: true },
      { date: "2026-12-22", status: "Pending", deducted: true },
    ]),
  )
  assert.equal(b.takenDays, 1)
  assert.equal(b.bookedAheadDays, 1)
  assert.equal(b.pendingDays, 1)
})

test("booking past accrual warns by default, blocks under a block policy", () => {
  const b = holidayBalance(jakeInput("2026-12-16"))
  const warn = checkBooking(b, 4, DEFAULT_HOLIDAY_POLICY)
  assert.equal(warn.allowed, true)
  assert.ok(warn.warning)
  assert.equal(checkBooking(b, 4, { ...DEFAULT_HOLIDAY_POLICY, overdraw: "block" }).allowed, false)
  assert.equal(checkBooking(b, 5, DEFAULT_HOLIDAY_POLICY).allowed, false)
  assert.equal(checkBooking(b, 0, DEFAULT_HOLIDAY_POLICY).allowed, false)
})

test("year end: statutory-only policy carries only protected days", () => {
  const policy = { ...DEFAULT_HOLIDAY_POLICY, carryOverDays: 0 }
  const plain = closeYear({ year: 2026, remainingYearDays: 3 }, policy, 0)
  assert.deepEqual([plain.carriedDays, plain.lostDays], [0, 3])
  const prot = closeYear({ year: 2026, remainingYearDays: 3 }, policy, 2)
  assert.equal(prot.carriedDays, 2)
  assert.equal(prot.lostDays, 1)
  assert.ok(prot.carryExpiresOn)
})

test("large unused balance is flagged from November", () => {
  const b = holidayBalance(jakeInput("2026-12-16"))
  assert.equal(balanceAtRisk(b, "2026-12-16", DEFAULT_HOLIDAY_POLICY), true)
  assert.equal(balanceAtRisk(b, "2026-06-01", DEFAULT_HOLIDAY_POLICY), false)
})

test("holiday pay uses average pay, else the hourly rate for a new starter", () => {
  const avg = holidayDailyRate({ weeklyPayNewestFirst: [104, 120, 0], qualifyingDaysPerWeek: 4, hourlyRate: 8, rotaPaidMins: 150 })
  assert.equal(avg.basis, "average-pay")
  assert.equal(avg.dailyRate, 28)
  assert.equal(avg.weeksUsed, 2)
  assert.ok(avg.note)
  const fresh = holidayDailyRate({ weeklyPayNewestFirst: [], qualifyingDaysPerWeek: 4, hourlyRate: 8, rotaPaidMins: 150 })
  assert.deepEqual([fresh.basis, fresh.dailyRate], ["hourly-rate", 20])
})
