// Client-safe holiday entitlement rules (UK statutory, Stage 7).
//
// - Leave year = calendar year (1 Jan to 31 Dec).
// - Entitlement = 5.6 weeks x contracted days per week, capped at 28 days.
//   Hours equivalent = 5.6 x contracted weekly hours (same cap applied).
// - Starters and leavers get the share for the part of the year employed.
// - Accrual is 1/12 of the year's entitlement per month employed, pro-rata
//   for part months by calendar day.
// - Where hours vary, the worked-proportion figure (12.07% of hours worked)
//   is shown alongside for comparison; it never replaces the statutory figure.
// - Holiday pay = average weekly pay over the 52-week reference period
//   (weeks with no pay skipped) / qualifying days per week.

export const STATUTORY_WEEKS = 5.6
export const STATUTORY_CAP_DAYS = 28
/** 5.6 / (52 - 5.6): the share of hours worked that accrues as holiday. */
export const WORKED_ACCRUAL_RATE = STATUTORY_WEEKS / (52 - STATUTORY_WEEKS)
export const HOLIDAY_PAY_REFERENCE_WEEKS = 52

export type OverdrawPolicy = "warn" | "block"

export type HolidayPolicy = {
  effectiveFrom: string
  /** Ordinary days that may roll into next year (0 = use it or lose it). */
  carryOverDays: number
  /** Months into the new year before protected carried days expire. */
  protectedCarryExpiryMonths: number
  /** What happens when a booking goes past holiday accrued so far. */
  overdraw: OverdrawPolicy
  /** From 1 Nov, flag anyone with more than this % of the year still unbooked. */
  largeBalancePct: number
}

/** Used until HR saves a policy (and before the Stage 7 migration). */
export const DEFAULT_HOLIDAY_POLICY: HolidayPolicy = {
  effectiveFrom: "2026-01-01",
  carryOverDays: 0,
  protectedCarryExpiryMonths: 18,
  overdraw: "warn",
  largeBalancePct: 50,
}

const round4 = (n: number) => Math.round(n * 10000) / 10000
const round2 = (n: number) => Math.round(n * 100) / 100

const isoToUtc = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate()

export function leaveYearOf(iso: string): number {
  return Number(iso.slice(0, 4))
}

export type ContractedDays = {
  days: number | null
  source: "hr" | "rota" | "missing"
  /** Plain-English note of any assumption, shown to HR and the apprentice. */
  assumption: string | null
}

/** Contracted days: HR's figure, else the rota in force (flagged), else unknown. */
export function contractedDaysFrom(hrDays: number | null, rotaDays: number | null): ContractedDays {
  if (hrDays != null && hrDays > 0) return { days: hrDays, source: "hr", assumption: null }
  if (rotaDays != null && rotaDays > 0)
    return {
      days: rotaDays,
      source: "rota",
      assumption: `Contracted days not recorded by HR. Assumed ${rotaDays} day${rotaDays === 1 ? "" : "s"} a week from the rota in force.`,
    }
  return {
    days: null,
    source: "missing",
    assumption: "Contracted days not recorded and no rota in force, so entitlement can't be worked out.",
  }
}

/** Full-year statutory entitlement for a working pattern. */
export function annualEntitlement(contractedDays: number | null, contractedHours: number | null) {
  if (contractedDays == null || contractedDays <= 0) return { days: null, hours: null }
  const uncapped = STATUTORY_WEEKS * contractedDays
  const days = round4(Math.min(STATUTORY_CAP_DAYS, uncapped))
  const hours = contractedHours == null ? null : round4(STATUTORY_WEEKS * contractedHours * (days / uncapped))
  return { days, hours }
}

/**
 * Months employed within `year` between `from` and `to` (inclusive), each
 * part month counted by calendar day (e.g. 20–31 Oct = 12/31 of a month).
 */
export function monthsEmployed(year: number, employedFrom: string | null, leavingDate: string | null, to: string): number {
  const start = Math.max(isoToUtc(`${year}-01-01`), employedFrom ? isoToUtc(employedFrom) : -Infinity)
  const endCandidates = [isoToUtc(`${year}-12-31`), isoToUtc(to)]
  if (leavingDate) endCandidates.push(isoToUtc(leavingDate))
  const end = Math.min(...endCandidates)
  if (end < start) return 0
  let months = 0
  for (let m = 0; m < 12; m++) {
    const mStart = Date.UTC(year, m, 1)
    const mEnd = Date.UTC(year, m, daysInMonth(year, m))
    const a = Math.max(start, mStart)
    const b = Math.min(end, mEnd)
    if (b < a) continue
    months += ((b - a) / 86_400_000 + 1) / daysInMonth(year, m)
  }
  return round4(months)
}

export type BookingDay = { date: string; status: string; deducted: boolean }

export type HolidayBalanceInput = {
  year: number
  asOf: string
  employedFrom: string | null
  leavingDate: string | null
  contracted: ContractedDays
  contractedHours: number | null
  /** Hours per day used to convert days to hours. */
  hoursPerDay: number | null
  carriedInDays: number
  /** One entry per booked day (rostered days only are `deducted`). */
  bookedDays: BookingDay[]
  workedHoursInYear: number
}

export type HolidayBalance = {
  year: number
  asOf: string
  contracted: ContractedDays
  annualDays: number | null
  annualHours: number | null
  /** Pro-rata share for the part of this year employed. */
  yearEntitlementDays: number | null
  accruedDays: number | null
  accruedHours: number | null
  carriedInDays: number
  takenDays: number
  bookedAheadDays: number
  pendingDays: number
  /** Accrued + carried − taken − booked ahead. */
  remainingAccruedDays: number | null
  /** Year entitlement + carried − taken − booked ahead. */
  remainingYearDays: number | null
  workedProportionHours: number
  workedProportionDays: number | null
  assumptions: string[]
}

export function holidayBalance(i: HolidayBalanceInput): HolidayBalance {
  const { days: annualDays, hours: annualHours } = annualEntitlement(i.contracted.days, i.contractedHours)
  const yearEnd = `${i.year}-12-31`
  const monthsToDate = monthsEmployed(i.year, i.employedFrom, i.leavingDate, i.asOf)
  const monthsInYear = monthsEmployed(i.year, i.employedFrom, i.leavingDate, yearEnd)
  const accruedDays = annualDays == null ? null : round4((annualDays / 12) * monthsToDate)
  const accruedHours = annualHours == null ? null : round4((annualHours / 12) * monthsToDate)
  const yearEntitlementDays = annualDays == null ? null : round4((annualDays / 12) * monthsInYear)

  const counted = i.bookedDays.filter((d) => d.deducted)
  const takenDays = counted.filter((d) => d.status === "Approved" && d.date <= i.asOf).length
  const bookedAheadDays = counted.filter((d) => d.status === "Approved" && d.date > i.asOf).length
  const pendingDays = counted.filter((d) => d.status === "Pending").length

  const assumptions: string[] = []
  if (i.contracted.assumption) assumptions.push(i.contracted.assumption)
  if (i.contractedHours == null) assumptions.push("Contracted weekly hours not recorded, so hours figures aren't shown.")
  if (monthsInYear < 12 && monthsInYear > 0)
    assumptions.push(`Pro-rata: employed for ${round2(monthsInYear)} of 12 months this leave year.`)

  const workedProportionHours = round2(i.workedHoursInYear * WORKED_ACCRUAL_RATE)
  return {
    year: i.year,
    asOf: i.asOf,
    contracted: i.contracted,
    annualDays,
    annualHours,
    yearEntitlementDays,
    accruedDays,
    accruedHours,
    carriedInDays: i.carriedInDays,
    takenDays,
    bookedAheadDays,
    pendingDays,
    remainingAccruedDays: accruedDays == null ? null : round4(accruedDays + i.carriedInDays - takenDays - bookedAheadDays),
    remainingYearDays:
      yearEntitlementDays == null ? null : round4(yearEntitlementDays + i.carriedInDays - takenDays - bookedAheadDays),
    workedProportionHours,
    workedProportionDays: i.hoursPerDay ? round2(workedProportionHours / i.hoursPerDay) : null,
    assumptions,
  }
}

export type BookingCheck = { allowed: boolean; warning: string | null; error: string | null }

/**
 * Check a new booking of `days` deductible days against the balance.
 * Past the year's entitlement is always refused. Past what has accrued so far
 * is a warning (default) or refused, depending on the policy.
 */
export function checkBooking(balance: HolidayBalance, days: number, policy: HolidayPolicy): BookingCheck {
  if (days <= 0)
    return { allowed: false, warning: null, error: "None of those dates are rostered working days, so there's nothing to book." }
  if (balance.remainingYearDays == null)
    return {
      allowed: false,
      warning: null,
      error: "Holiday entitlement can't be worked out yet (contracted days missing). HR needs to add them first.",
    }
  if (days > balance.remainingYearDays + 1e-9)
    return {
      allowed: false,
      warning: null,
      error: `That's ${days} day${days === 1 ? "" : "s"} but only ${fmtDays(balance.remainingYearDays)} are left for this leave year.`,
    }
  const accrued = balance.remainingAccruedDays ?? 0
  if (days > accrued + 1e-9) {
    const msg = `This goes ${fmtDays(days - accrued)} past the holiday accrued so far (${fmtDays(accrued)} available today).`
    if (policy.overdraw === "block") return { allowed: false, warning: null, error: `${msg} Holiday policy doesn't allow booking ahead of accrual.` }
    return { allowed: true, warning: `${msg} Allowed under the holiday policy, but HR will see it flagged.`, error: null }
  }
  return { allowed: true, warning: null, error: null }
}

export type YearEndClosure = {
  remainingDays: number
  carriedDays: number
  protectedCarryDays: number
  lostDays: number
  /** When protected carried days expire; ordinary carry expires 31 Dec next year. */
  carryExpiresOn: string | null
}

/**
 * Close a leave year: ordinary days carry up to the policy limit, protected
 * days (e.g. couldn't be taken because of sickness or family leave) carry on
 * top, and the rest is lost.
 */
export function closeYear(
  balance: Pick<HolidayBalance, "year" | "remainingYearDays">,
  policy: HolidayPolicy,
  protectedCarryDays: number,
): YearEndClosure {
  const remaining = Math.max(0, balance.remainingYearDays ?? 0)
  const protectedDays = Math.min(remaining, Math.max(0, protectedCarryDays))
  const ordinary = Math.min(remaining - protectedDays, Math.max(0, policy.carryOverDays))
  const carried = round4(ordinary + protectedDays)
  let carryExpiresOn: string | null = null
  if (protectedDays > 0) {
    const d = new Date(Date.UTC(balance.year + 1, policy.protectedCarryExpiryMonths, 0))
    carryExpiresOn = d.toISOString().slice(0, 10)
  } else if (ordinary > 0) carryExpiresOn = `${balance.year + 1}-12-31`
  return {
    remainingDays: round4(remaining),
    carriedDays: carried,
    protectedCarryDays: round4(protectedDays),
    lostDays: round4(remaining - carried),
    carryExpiresOn,
  }
}

/** True from 1 Nov when more than the policy share of the year is unbooked. */
export function balanceAtRisk(balance: HolidayBalance, today: string, policy: HolidayPolicy): boolean {
  if (today.slice(5) < "11-01") return false
  if (balance.remainingYearDays == null || !balance.yearEntitlementDays) return false
  return balance.remainingYearDays > (balance.yearEntitlementDays * policy.largeBalancePct) / 100
}

export type HolidayPayRate = {
  dailyRate: number | null
  basis: "average-pay" | "hourly-rate" | "none"
  weeksUsed: number
  note: string | null
}

/**
 * Pay for one day of holiday: average weekly pay over up to 52 paid weeks
 * divided by qualifying days per week. Falls back to hourly rate x rostered
 * hours when there is no pay history yet (new starter).
 */
export function holidayDailyRate(input: {
  weeklyPayNewestFirst: number[]
  qualifyingDaysPerWeek: number
  hourlyRate: number | null
  rotaPaidMins: number
}): HolidayPayRate {
  const weeks = input.weeklyPayNewestFirst.filter((p) => p > 0).slice(0, HOLIDAY_PAY_REFERENCE_WEEKS)
  if (weeks.length) {
    const average = weeks.reduce((s, p) => s + p, 0) / weeks.length
    const dailyRate = round2(average / Math.max(1, input.qualifyingDaysPerWeek))
    return {
      dailyRate,
      basis: "average-pay",
      weeksUsed: weeks.length,
      note:
        weeks.length < HOLIDAY_PAY_REFERENCE_WEEKS
          ? `Holiday pay averaged over ${weeks.length} paid week${weeks.length === 1 ? "" : "s"} (fewer than the 52-week reference period).`
          : null,
    }
  }
  if (input.hourlyRate != null && input.rotaPaidMins > 0)
    return {
      dailyRate: round2((input.rotaPaidMins / 60) * input.hourlyRate),
      basis: "hourly-rate",
      weeksUsed: 0,
      note: "No pay history yet, so holiday is paid at the hourly rate for the rostered hours.",
    }
  return { dailyRate: null, basis: "none", weeksUsed: 0, note: "Holiday day can't be priced: no pay history and no rostered hours." }
}

export function fmtDays(n: number): string {
  const v = round2(n)
  return `${Number.isInteger(v) ? v : v.toFixed(2)} day${v === 1 ? "" : "s"}`
}

export function fmtHours(n: number): string {
  const v = round2(n)
  return `${Number.isInteger(v) ? v : v.toFixed(2)}h`
}
