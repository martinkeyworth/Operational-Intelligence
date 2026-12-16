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
  holidayHourlyRate,
  holidayLineAmount,
  NON_APPRENTICE_ALLOWANCE_FOOTNOTE,
  suggestedAllowanceLabel,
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

// ---- Holiday entitlement (apprentices: HOURS primary) -------------------

// Jake: 16 contracted hours/week over 4 contracted days = 4h/day.
const jakeContracted = contractedDaysFrom(4, 4)

function jakeInput(asOf: string, bookedDays: BookingDay[] = []): HolidayBalanceInput {
  return {
    year: 2026,
    asOf,
    employedFrom: "2026-10-20",
    leavingDate: null,
    contracted: jakeContracted,
    contractedHours: 16,
    carriedInHours: 0,
    bookedDays,
    workedHoursInYear: 0,
  }
}

test("annual entitlement = 5.6 weeks x contracted weekly hours, capped at 28 day-equivalents", () => {
  // Jake: 5.6 x 16h = 89.6h = 22.4 day-equivalents at 4h/day.
  assert.deepEqual(annualEntitlement(4, 16), { hours: 89.6, days: 22.4, hoursPerDay: 4 })
  // 6 days / 40h: 5.6 x 40 = 224h, capped at 28 x 6.6667h = 186.6667h.
  assert.deepEqual(annualEntitlement(6, 40), { hours: 186.6667, days: 28, hoursPerDay: 6.6667 })
  // Hours are primary: no contracted days still gives hours, no day-equivalent.
  assert.deepEqual(annualEntitlement(null, 16), { hours: 89.6, days: null, hoursPerDay: null })
  assert.equal(annualEntitlement(4, null).hours, null)
})

test("part months count by calendar day", () => {
  assert.equal(monthsEmployed(2026, "2026-10-20", null, "2026-12-31"), 2.3871)
  assert.equal(monthsEmployed(2026, "2026-10-20", null, "2026-12-16"), 1.9032)
})

test("Jake at 16 Dec 2026: balance in hours (day-equivalents secondary)", () => {
  const b = holidayBalance(jakeInput("2026-12-16"))
  assert.equal(b.annualHours, 89.6)
  assert.equal(b.hoursPerDay, 4)
  assert.equal(b.yearEntitlementHours, 17.8237) // 89.6 / 12 x 2.3871 months
  assert.equal(b.accruedHours, 14.2106) // 89.6 / 12 x 1.9032 months
  assert.equal(b.takenHours, 0)
  assert.equal(b.bookedAheadHours, 0)
  assert.equal(b.remainingAccruedHours, 14.2106)
  assert.equal(b.remainingYearHours, 17.8237)
  assert.deepEqual(
    [b.dayEq.annual, b.dayEq.yearEntitlement, b.dayEq.accrued, b.dayEq.remainingAccrued],
    [22.4, 4.4559, 3.5527, 3.5527],
  )
})

test("contracted days fall back to the rota with a flagged assumption", () => {
  const c = contractedDaysFrom(null, 4)
  assert.equal(c.source, "rota")
  assert.ok(c.assumption)
  assert.equal(contractedDaysFrom(null, null).days, null)
})

test("bookings deduct rostered paid hours of working days only", () => {
  const b = holidayBalance(
    jakeInput("2026-12-16", [
      { date: "2026-12-08", status: "Approved", deducted: true, hours: 4 },
      { date: "2026-12-09", status: "Approved", deducted: false, hours: 0 },
      { date: "2026-12-19", status: "Approved", deducted: true, hours: 3.5 },
      { date: "2026-12-22", status: "Pending", deducted: true, hours: 4 },
    ]),
  )
  assert.equal(b.takenHours, 4)
  assert.equal(b.bookedAheadHours, 3.5)
  assert.equal(b.pendingHours, 4)
  assert.equal(b.dayEq.taken, 1)
})

test("booking past accrued hours warns by default, blocks under a block policy", () => {
  const b = holidayBalance(jakeInput("2026-12-16"))
  const warn = checkBooking(b, 16, DEFAULT_HOLIDAY_POLICY) // 16h > 14.2106h accrued
  assert.equal(warn.allowed, true)
  assert.match(warn.warning ?? "", /1\.79h/)
  assert.equal(checkBooking(b, 16, { ...DEFAULT_HOLIDAY_POLICY, overdraw: "block" }).allowed, false)
  assert.equal(checkBooking(b, 20, DEFAULT_HOLIDAY_POLICY).allowed, false) // > 17.8237h left in year
  assert.equal(checkBooking(b, 0, DEFAULT_HOLIDAY_POLICY).allowed, false)
})

test("year end: statutory-only policy carries only protected hours", () => {
  const policy = { ...DEFAULT_HOLIDAY_POLICY, carryOverHours: 0 }
  const plain = closeYear({ year: 2026, remainingYearHours: 12 }, policy, 0)
  assert.deepEqual([plain.carriedHours, plain.lostHours], [0, 12])
  const prot = closeYear({ year: 2026, remainingYearHours: 12 }, policy, 8)
  assert.equal(prot.carriedHours, 8)
  assert.equal(prot.lostHours, 4)
  assert.ok(prot.carryExpiresOn)
})

test("large unused balance (hours) is flagged from November", () => {
  const b = holidayBalance(jakeInput("2026-12-16"))
  assert.equal(balanceAtRisk(b, "2026-12-16", DEFAULT_HOLIDAY_POLICY), true)
  assert.equal(balanceAtRisk(b, "2026-06-01", DEFAULT_HOLIDAY_POLICY), false)
})

test("holiday pay line = hours taken x average hourly rate", () => {
  // £104 for 13h + £120 for 15h = £224 / 28h = £8.00/h; an unpaid week is skipped.
  const avg = holidayHourlyRate({
    weeksNewestFirst: [
      { pay: 104, hours: 13 },
      { pay: 120, hours: 15 },
      { pay: 0, hours: 0 },
    ],
    hourlyRate: 7,
  })
  assert.equal(avg.basis, "average-hourly")
  assert.equal(avg.hourlyRate, 8)
  assert.equal(avg.weeksUsed, 2)
  assert.ok(avg.note)
  assert.equal(holidayLineAmount(4, avg), 32)
  assert.equal(holidayLineAmount(2.5, avg), 20)
  // New starter with no history: the hourly rate in force (Jake: £8.00).
  const fresh = holidayHourlyRate({ weeksNewestFirst: [], hourlyRate: 8 })
  assert.deepEqual([fresh.basis, fresh.hourlyRate], ["hourly-rate", 8])
  assert.equal(holidayLineAmount(4, fresh), 32)
  assert.equal(holidayLineAmount(0, fresh), null)
})

test("non-apprentice 28 days is labelled suggested, never statutory", () => {
  assert.equal(suggestedAllowanceLabel(28), "28 days *suggested")
  assert.match(NON_APPRENTICE_ALLOWANCE_FOOTNOTE, /not a statutory entitlement/i)
  assert.doesNotMatch(suggestedAllowanceLabel(28), /statutory/i)
})
