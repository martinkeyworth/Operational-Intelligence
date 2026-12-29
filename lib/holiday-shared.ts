// Client-safe holiday entitlement rules (UK statutory, Stage 7) for APPRENTICES.
//
// HOURS are the primary unit. Days are only ever shown as a secondary
// "day-equivalent" (hours / contracted hours per day).
//
// - Leave year = calendar year (1 Jan to 31 Dec).
// - Statutory entitlement (hours) = 5.6 weeks x contracted weekly hours,
//   with the 28-day cap applied in day-equivalents (28 x contracted hours/day).
//   e.g. 4 days / 16h a week -> 5.6 x 16 = 89.6h (= 22.4 day-equivalents at 4h/day).
// - Starters and leavers get the share for the part of the year employed.
// - Accrual is 1/12 of the year's hours per month employed, pro-rata for part
//   months by calendar day.
// - A booking deducts the ROSTERED paid hours of each working day it covers.
// - Holiday pay = hours taken x average hourly rate, where the average hourly
//   rate = worked pay / worked hours over up to 52 paid weeks (falls back to
//   the hourly rate in force when there's no pay history yet).
//
// Non-apprentices are NOT covered here. Their 28-day figure in the app is a
// suggested allowance only, not a statutory entitlement (see NON_APPRENTICE_*).

export const STATUTORY_WEEKS = 5.6
export const STATUTORY_CAP_DAYS = 28
/** 5.6 / (52 - 5.6): the share of hours worked that accrues as holiday. */
export const WORKED_ACCRUAL_RATE = STATUTORY_WEEKS / (52 - STATUTORY_WEEKS)
export const HOLIDAY_PAY_REFERENCE_WEEKS = 52

/** Wording for the non-apprentice 28-day figure: suggested only, never statutory. */
export const NON_APPRENTICE_ALLOWANCE_LABEL = "*suggested"
export const NON_APPRENTICE_ALLOWANCE_FOOTNOTE =
  "*Suggested only. This 28-day figure is a suggested holiday allowance and is not a statutory entitlement in this app for non-apprentices."

export function suggestedAllowanceLabel(days: number): string {
  return `${days} days ${NON_APPRENTICE_ALLOWANCE_LABEL}`
}

export type OverdrawPolicy = "warn" | "block"

export type HolidayPolicy = {
  effectiveFrom: string
  /** Ordinary hours that may roll into next year (0 = use it or lose it). */
  carryOverHours: number
  /** Months into the new year before protected carried hours expire. */
  protectedCarryExpiryMonths: number
  /** What happens when a booking goes past holiday accrued so far. */
  overdraw: OverdrawPolicy
  /** From 1 Nov, flag anyone with more than this % of the year still unbooked. */
  largeBalancePct: number
}

/** Used until HR saves a policy (and before the Stage 7 migration). */
export const DEFAULT_HOLIDAY_POLICY: HolidayPolicy = {
  effectiveFrom: "2026-01-01",
  carryOverHours: 0,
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

/**
 * Full-year statutory entitlement in HOURS for a working pattern, with the
 * day-equivalent alongside. Needs contracted weekly hours; contracted days
 * are only used for the 28-day cap and the day-equivalent conversion.
 */
export function annualEntitlement(contractedDays: number | null, contractedHours: number | null) {
  if (contractedHours == null || contractedHours <= 0) return { hours: null, days: null, hoursPerDay: null }
  const uncappedHours = STATUTORY_WEEKS * contractedHours
  if (contractedDays == null || contractedDays <= 0)
    return { hours: round4(uncappedHours), days: null, hoursPerDay: null }
  const hoursPerDay = contractedHours / contractedDays
  const capHours = STATUTORY_CAP_DAYS * hoursPerDay
  const hours = round4(Math.min(uncappedHours, capHours))
  return { hours, days: round4(hours / hoursPerDay), hoursPerDay: round4(hoursPerDay) }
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

/** One booked date. `hours` = rostered paid hours deducted (0 when not a working day). */
export type BookingDay = { date: string; status: string; deducted: boolean; hours: number }

export type HolidayBalanceInput = {
  year: number
  asOf: string
  employedFrom: string | null
  leavingDate: string | null
  contracted: ContractedDays
  contractedHours: number | null
  carriedInHours: number
  /** One entry per booked day (rostered days only are `deducted`). */
  bookedDays: BookingDay[]
  workedHoursInYear: number
}

export type HolidayBalance = {
  year: number
  asOf: string
  contracted: ContractedDays
  contractedHours: number | null
  /** Contracted hours / contracted days — used only for day-equivalents. */
  hoursPerDay: number | null
  annualHours: number | null
  /** Pro-rata share for the part of this year employed. */
  yearEntitlementHours: number | null
  accruedHours: number | null
  carriedInHours: number
  takenHours: number
  bookedAheadHours: number
  pendingHours: number
  /** Accrued + carried − taken − booked ahead. */
  remainingAccruedHours: number | null
  /** Year entitlement + carried − taken − booked ahead. */
  remainingYearHours: number | null
  workedProportionHours: number
  /** Secondary day-equivalents (hours / hoursPerDay); null when hours/day unknown. */
  dayEq: {
    annual: number | null
    yearEntitlement: number | null
    accrued: number | null
    taken: number | null
    bookedAhead: number | null
    pending: number | null
    remainingAccrued: number | null
    remainingYear: number | null
  }
  assumptions: string[]
}

export function holidayBalance(i: HolidayBalanceInput): HolidayBalance {
  const { hours: annualHours, hoursPerDay } = annualEntitlement(i.contracted.days, i.contractedHours)
  const yearEnd = `${i.year}-12-31`
  const monthsToDate = monthsEmployed(i.year, i.employedFrom, i.leavingDate, i.asOf)
  const monthsInYear = monthsEmployed(i.year, i.employedFrom, i.leavingDate, yearEnd)
  const accruedHours = annualHours == null ? null : round4((annualHours / 12) * monthsToDate)
  const yearEntitlementHours = annualHours == null ? null : round4((annualHours / 12) * monthsInYear)

  const counted = i.bookedDays.filter((d) => d.deducted)
  const sum = (ds: BookingDay[]) => round4(ds.reduce((s, d) => s + d.hours, 0))
  const takenHours = sum(counted.filter((d) => d.status === "Approved" && d.date <= i.asOf))
  const bookedAheadHours = sum(counted.filter((d) => d.status === "Approved" && d.date > i.asOf))
  const pendingHours = sum(counted.filter((d) => d.status === "Pending"))

  const remainingAccruedHours =
    accruedHours == null ? null : round4(accruedHours + i.carriedInHours - takenHours - bookedAheadHours)
  const remainingYearHours =
    yearEntitlementHours == null ? null : round4(yearEntitlementHours + i.carriedInHours - takenHours - bookedAheadHours)

  const assumptions: string[] = []
  if (i.contracted.assumption) assumptions.push(i.contracted.assumption)
  if (i.contractedHours == null)
    assumptions.push("Contracted weekly hours not recorded (Hourly Pay), so the entitlement in hours can't be worked out.")
  if (monthsInYear < 12 && monthsInYear > 0)
    assumptions.push(`Pro-rata: employed for ${round2(monthsInYear)} of 12 months this leave year.`)

  const eq = (h: number | null) => (h == null || !hoursPerDay ? null : round4(h / hoursPerDay))
  return {
    year: i.year,
    asOf: i.asOf,
    contracted: i.contracted,
    contractedHours: i.contractedHours,
    hoursPerDay,
    annualHours,
    yearEntitlementHours,
    accruedHours,
    carriedInHours: i.carriedInHours,
    takenHours,
    bookedAheadHours,
    pendingHours,
    remainingAccruedHours,
    remainingYearHours,
    workedProportionHours: round2(i.workedHoursInYear * WORKED_ACCRUAL_RATE),
    dayEq: {
      annual: eq(annualHours),
      yearEntitlement: eq(yearEntitlementHours),
      accrued: eq(accruedHours),
      taken: eq(takenHours),
      bookedAhead: eq(bookedAheadHours),
      pending: eq(pendingHours),
      remainingAccrued: eq(remainingAccruedHours),
      remainingYear: eq(remainingYearHours),
    },
    assumptions,
  }
}

/**
 * The four apprentice holiday figures every view shows, computed once so they
 * always reconcile: remaining = pro-rata + carried in − taken − approved ahead.
 * "Accrued so far" is a separate figure (built up to `asOf`), never used as the
 * headline remaining — mixing the two caused a 0.48h gap (30–31 Dec not yet
 * accrued on 29 Dec: 89.6h ÷ 12 × 2/31).
 */
export type HolidaySummary =
  | {
      ok: true
      entitlementHours: number
      proRataHours: number
      carriedInHours: number
      takenHours: number
      bookedAheadHours: number
      remainingHours: number
      accruedSoFarHours: number
    }
  | { ok: false; reason: string }

export const HOLIDAY_HOURS_MISSING_REASON =
  "Contracted weekly hours not recorded (Hourly Pay), so the hours-based entitlement can't be worked out."

export function holidaySummary(b: HolidayBalance): HolidaySummary {
  if (b.annualHours == null || b.yearEntitlementHours == null || b.accruedHours == null)
    return { ok: false, reason: HOLIDAY_HOURS_MISSING_REASON }
  return {
    ok: true,
    entitlementHours: b.annualHours,
    proRataHours: b.yearEntitlementHours,
    carriedInHours: b.carriedInHours,
    takenHours: b.takenHours,
    bookedAheadHours: b.bookedAheadHours,
    remainingHours: round4(b.yearEntitlementHours + b.carriedInHours - b.takenHours - b.bookedAheadHours),
    accruedSoFarHours: b.accruedHours,
  }
}

/** Apprentice contract wording: hours-based, never "28 days". */
export function apprenticeHolidayWording(contractedHours: number | null): string {
  if (contractedHours == null || contractedHours <= 0)
    return "Holiday allowance: 5.6 weeks × contracted weekly hours (hours not recorded yet), pro-rata for part years"
  return `Holiday allowance: ${fmtHours(round4(STATUTORY_WEEKS * contractedHours))} a year (5.6 weeks × ${fmtHours(contractedHours)} a week), pro-rata for part years`
}

export type BookingCheck = { allowed: boolean; warning: string | null; error: string | null }

/** "14.21h (≈3.55 day-equivalents)" — hours first, days only as a secondary figure. */
export function fmtHoursWithDays(hours: number, hoursPerDay: number | null): string {
  if (!hoursPerDay) return fmtHours(hours)
  const d = round2(hours / hoursPerDay)
  return `${fmtHours(hours)} (≈${Number.isInteger(d) ? d : d.toFixed(2)} day-equivalent${d === 1 ? "" : "s"})`
}

/**
 * Check a new booking of `hours` rostered hours against the balance.
 * Past the year's entitlement is always refused. Past what has accrued so far
 * is a warning (default) or refused, depending on the policy.
 */
export function checkBooking(balance: HolidayBalance, hours: number, policy: HolidayPolicy): BookingCheck {
  const f = (h: number) => fmtHoursWithDays(h, balance.hoursPerDay)
  if (hours <= 0)
    return { allowed: false, warning: null, error: "None of those dates are rostered working days, so there's nothing to book." }
  if (balance.remainingYearHours == null)
    return {
      allowed: false,
      warning: null,
      error: "Holiday entitlement can't be worked out yet (contracted weekly hours missing). HR needs to add them first.",
    }
  if (hours > balance.remainingYearHours + 1e-9)
    return {
      allowed: false,
      warning: null,
      error: `That's ${f(hours)} of rostered time but only ${f(Math.max(0, balance.remainingYearHours))} is left for this leave year.`,
    }
  const accrued = balance.remainingAccruedHours ?? 0
  if (hours > accrued + 1e-9) {
    const msg = `This goes ${f(hours - accrued)} past the holiday accrued so far (${f(Math.max(0, accrued))} available today).`
    if (policy.overdraw === "block") return { allowed: false, warning: null, error: `${msg} Holiday policy doesn't allow booking ahead of accrual.` }
    return { allowed: true, warning: `${msg} Allowed under the holiday policy, but HR will see it flagged.`, error: null }
  }
  return { allowed: true, warning: null, error: null }
}

export type YearEndClosure = {
  remainingHours: number
  carriedHours: number
  protectedCarryHours: number
  lostHours: number
  /** When protected carried hours expire; ordinary carry expires 31 Dec next year. */
  carryExpiresOn: string | null
}

/**
 * Close a leave year: ordinary hours carry up to the policy limit, protected
 * hours (e.g. couldn't be taken because of sickness or family leave) carry on
 * top, and the rest is lost.
 */
export function closeYear(
  balance: Pick<HolidayBalance, "year" | "remainingYearHours">,
  policy: HolidayPolicy,
  protectedCarryHours: number,
): YearEndClosure {
  const remaining = Math.max(0, balance.remainingYearHours ?? 0)
  const protectedHours = Math.min(remaining, Math.max(0, protectedCarryHours))
  const ordinary = Math.min(remaining - protectedHours, Math.max(0, policy.carryOverHours))
  const carried = round4(ordinary + protectedHours)
  let carryExpiresOn: string | null = null
  if (protectedHours > 0) {
    const d = new Date(Date.UTC(balance.year + 1, policy.protectedCarryExpiryMonths, 0))
    carryExpiresOn = d.toISOString().slice(0, 10)
  } else if (ordinary > 0) carryExpiresOn = `${balance.year + 1}-12-31`
  return {
    remainingHours: round4(remaining),
    carriedHours: carried,
    protectedCarryHours: round4(protectedHours),
    lostHours: round4(remaining - carried),
    carryExpiresOn,
  }
}

/** True from 1 Nov when more than the policy share of the year's hours is unbooked. */
export function balanceAtRisk(balance: HolidayBalance, today: string, policy: HolidayPolicy): boolean {
  if (today.slice(5) < "11-01") return false
  if (balance.remainingYearHours == null || !balance.yearEntitlementHours) return false
  return balance.remainingYearHours > (balance.yearEntitlementHours * policy.largeBalancePct) / 100
}

export type PaidWeek = { pay: number; hours: number }

export type HolidayPayRate = {
  /** £ per hour of holiday. A holiday line = hours taken x this rate. */
  hourlyRate: number | null
  basis: "average-hourly" | "hourly-rate" | "none"
  weeksUsed: number
  note: string | null
}

/**
 * Average hourly rate for holiday pay: worked pay / worked hours over up to
 * 52 paid weeks (weeks with no pay skipped). Falls back to the hourly rate in
 * force when there's no pay history yet (new starter).
 */
export function holidayHourlyRate(input: { weeksNewestFirst: PaidWeek[]; hourlyRate: number | null }): HolidayPayRate {
  const weeks = input.weeksNewestFirst.filter((w) => w.pay > 0 && w.hours > 0).slice(0, HOLIDAY_PAY_REFERENCE_WEEKS)
  if (weeks.length) {
    const pay = weeks.reduce((s, w) => s + w.pay, 0)
    const hours = weeks.reduce((s, w) => s + w.hours, 0)
    return {
      hourlyRate: round4(pay / hours),
      basis: "average-hourly",
      weeksUsed: weeks.length,
      note:
        weeks.length < HOLIDAY_PAY_REFERENCE_WEEKS
          ? `Holiday pay average hourly rate taken over ${weeks.length} paid week${weeks.length === 1 ? "" : "s"} (fewer than the 52-week reference period).`
          : null,
    }
  }
  if (input.hourlyRate != null && input.hourlyRate > 0)
    return {
      hourlyRate: input.hourlyRate,
      basis: "hourly-rate",
      weeksUsed: 0,
      note: "No pay history yet, so holiday is paid at the hourly rate in force.",
    }
  return { hourlyRate: null, basis: "none", weeksUsed: 0, note: "Holiday can't be priced: no pay history and no hourly rate." }
}

/** Holiday pay line: hours taken x average hourly rate, to the penny. */
export function holidayLineAmount(hoursTaken: number, rate: HolidayPayRate): number | null {
  if (rate.hourlyRate == null || hoursTaken <= 0) return null
  return round2(hoursTaken * rate.hourlyRate)
}

export function fmtDays(n: number): string {
  const v = round2(n)
  return `${Number.isInteger(v) ? v : v.toFixed(2)} day${v === 1 ? "" : "s"}`
}

export function fmtHours(n: number): string {
  const v = round2(n)
  return `${Number.isInteger(v) ? v : v.toFixed(2)}h`
}
