import "server-only"
import { cache } from "react"
import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  apprenticeRotaChanges,
  apprenticeRotaPatterns,
  apprenticeWeeklyHours,
  apprenticeWorkingPatterns,
  barberPayRates,
  barbers,
  holidayPolicies,
  holidayYearClosures,
  leaveRequests,
  sites,
} from "@/lib/db/schema"
import { addDaysIso, dayOfWeek, paidMinutes, shiftMinutes } from "@/lib/rota-shared"
import { workedMinutes, type HoursDay } from "@/lib/hours-shared"
import { isClosureDay } from "@/lib/confirmation-rules-shared"
import { buildDeductionLedger, reviewDatesForYear, type DayInput, type LedgerRow } from "@/lib/holiday-deduction-shared"
import {
  CONFIRM_MIGRATION_PENDING,
  absenceReasonSchemaReady,
  absenceReasonsFor,
  confirmationWriteBlock,
} from "@/lib/confirmation-store"
import {
  DEFAULT_HOLIDAY_POLICY,
  contractedDaysFrom,
  holidayBalance,
  type BookingDay,
  type HolidayBalance,
  type HolidayPolicy,
} from "@/lib/holiday-shared"
import { checkBooking as checkBookingForApproval } from "@/lib/holiday-shared"

/**
 * Preview shares the production database. Until scripts/stage-7-migration.sql
 * is applied the holiday tables don't exist, so readers fall back to the
 * default policy / rota-derived pattern and every writer refuses.
 */
export const holidaySchemaReady = cache(async (): Promise<boolean> => {
  try {
    const res = await db.execute(sql`
      select to_regclass('public.holiday_policies') is not null as p,
             to_regclass('public.apprentice_working_patterns') is not null as w,
             to_regclass('public.holiday_year_closures') is not null as c
    `)
    const row =
      (res as unknown as { rows: Record<string, unknown>[] }).rows?.[0] ?? (res as unknown as Record<string, unknown>[])[0]
    return row?.p === true && row?.w === true && row?.c === true
  } catch (e) {
    console.error("[holiday] schema readiness check failed", e)
    return false
  }
})

export async function holidayWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV === "preview" && process.env.PAYSLIP_PREVIEW_WRITES !== "1")
    return "This is a preview build, which shares the live database, so holiday changes are locked here. Nothing was saved."
  if (!(await holidaySchemaReady()))
    return "Holiday entitlement isn't switched on yet: the Stage 7 database migration hasn't been applied. Nothing was saved."
  return null
}

export async function getHolidayPolicy(asOf: string): Promise<HolidayPolicy> {
  if (!(await holidaySchemaReady())) return DEFAULT_HOLIDAY_POLICY
  const [row] = await db
    .select()
    .from(holidayPolicies)
    .where(lte(holidayPolicies.effectiveFrom, asOf))
    .orderBy(sql`${holidayPolicies.effectiveFrom} desc`)
    .limit(1)
  if (!row) return DEFAULT_HOLIDAY_POLICY
  return {
    effectiveFrom: String(row.effectiveFrom),
    carryOverHours: Number(row.carryOverHours),
    protectedCarryExpiryMonths: row.protectedCarryExpiryMonths,
    overdraw: row.overdraw === "block" ? "block" : "warn",
    largeBalancePct: row.largeBalancePct,
  }
}

type Shift = { start: string; end: string } | null
const shiftPaid = (s: Shift | undefined) => (s ? paidMinutes(shiftMinutes(s)) : 0)

/** Rostered paid minutes for each date (one-off change beats the pattern). Null = no rota at all. */
async function rotaMinutesFor(barberId: number, dates: string[]): Promise<Map<string, number> | null> {
  if (!dates.length) return new Map()
  const [patterns, changes] = await Promise.all([
    db
      .select()
      .from(apprenticeRotaPatterns)
      .where(eq(apprenticeRotaPatterns.barberId, barberId))
      .orderBy(asc(apprenticeRotaPatterns.effectiveFrom), asc(apprenticeRotaPatterns.createdAt)),
    db
      .select()
      .from(apprenticeRotaChanges)
      .where(and(eq(apprenticeRotaChanges.barberId, barberId), inArray(apprenticeRotaChanges.date, dates))),
  ])
  if (!patterns.length && !changes.length) return null
  const out = new Map<string, number>()
  for (const date of dates) {
    const change = changes
      .filter((c) => String(c.date) === date)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
    if (change) {
      out.set(date, change.startTime && change.endTime ? shiftPaid({ start: change.startTime, end: change.endTime }) : 0)
      continue
    }
    const inForce = patterns.filter((p) => String(p.effectiveFrom) <= date).at(-1) ?? patterns[0]
    out.set(date, inForce ? shiftPaid((inForce.days as Shift[])[dayOfWeek(date)]) : 0)
  }
  return out
}

function datesBetween(start: string, end: string): string[] {
  const out: string[] = []
  for (let d = start; d <= end && out.length < 400; d = addDaysIso(d, 1)) out.push(d)
  return out
}

/**
 * Which dates of a booking come off the balance (rostered working days only)
 * and how many rostered paid HOURS each one deducts. With no rota at all,
 * every day except Sunday counts at `fallbackHoursPerDay` and HR is told.
 */
export async function deductibleDates(barberId: number, start: string, end: string, fallbackHoursPerDay: number | null = null) {
  const dates = datesBetween(start, end)
  const rota = await rotaMinutesFor(barberId, dates)
  const hoursByDate = new Map<string, number>()
  if (!rota) {
    const deductible = dates.filter((d) => dayOfWeek(d) !== 0)
    for (const d of deductible) hoursByDate.set(d, fallbackHoursPerDay ?? 0)
    return {
      dates,
      deductible,
      hoursByDate,
      hours: Math.round(deductible.length * (fallbackHoursPerDay ?? 0) * 10000) / 10000,
      note: "No rota recorded, so every day except Sunday was counted at contracted hours per day. HR should check this.",
    }
  }
  const deductible = dates.filter((d) => (rota.get(d) ?? 0) > 0)
  for (const d of deductible) hoursByDate.set(d, (rota.get(d) ?? 0) / 60)
  const hours = Math.round(deductible.reduce((s, d) => s + (hoursByDate.get(d) ?? 0), 0) * 10000) / 10000
  return { dates, deductible, hoursByDate, hours, note: null }
}

type PersonRow = {
  id: number
  name: string
  siteName: string | null
  startDate: string | null
  apprenticeStartDate: string | null
  leavingDate: string | null
}

async function loadInputs(person: PersonRow, year: number, asOf: string) {
  const ready = await holidaySchemaReady()
  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`
  const [patterns, workPatterns, payRates, bookings, hours, closures] = await Promise.all([
    db
      .select()
      .from(apprenticeRotaPatterns)
      .where(eq(apprenticeRotaPatterns.barberId, person.id))
      .orderBy(asc(apprenticeRotaPatterns.effectiveFrom), asc(apprenticeRotaPatterns.createdAt)),
    ready
      ? db
          .select()
          .from(apprenticeWorkingPatterns)
          .where(eq(apprenticeWorkingPatterns.barberId, person.id))
          .orderBy(asc(apprenticeWorkingPatterns.effectiveFrom), asc(apprenticeWorkingPatterns.createdAt))
      : Promise.resolve([] as (typeof apprenticeWorkingPatterns.$inferSelect)[]),
    db
      .select()
      .from(barberPayRates)
      .where(eq(barberPayRates.barberId, person.id))
      .orderBy(asc(barberPayRates.effectiveFrom), asc(barberPayRates.createdAt)),
    db
      .select()
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.barberId, person.id),
          eq(leaveRequests.kind, "holiday"),
          lte(leaveRequests.startDate, yearEnd),
          gte(leaveRequests.endDate, yearStart),
        ),
      ),
    db
      .select({ days: apprenticeWeeklyHours.days })
      .from(apprenticeWeeklyHours)
      .where(
        and(
          eq(apprenticeWeeklyHours.barberId, person.id),
          eq(apprenticeWeeklyHours.status, "confirmed"),
          gte(apprenticeWeeklyHours.weekEnding, yearStart),
        ),
      ),
    ready
      ? db
          .select()
          .from(holidayYearClosures)
          .where(and(eq(holidayYearClosures.barberId, person.id), eq(holidayYearClosures.leaveYear, year - 1)))
      : Promise.resolve([] as (typeof holidayYearClosures.$inferSelect)[]),
  ])

  const hrDays = workPatterns.filter((p) => String(p.effectiveFrom) <= asOf).at(-1) ?? null
  const rotaPattern = patterns.filter((p) => String(p.effectiveFrom) <= asOf).at(-1) ?? patterns.at(-1) ?? null
  const rotaDays = rotaPattern ? (rotaPattern.days as Shift[]).filter((s) => shiftPaid(s) > 0).length : null
  const rotaWeekMins = rotaPattern ? (rotaPattern.days as Shift[]).reduce((s, d) => s + shiftPaid(d), 0) : 0
  const contracted = contractedDaysFrom(hrDays ? Number(hrDays.contractedDays) : null, rotaDays)

  const payRate = payRates.filter((p) => String(p.effectiveFrom) <= asOf).at(-1) ?? null
  const contractedHours = payRate?.contractedHours != null ? Number(payRate.contractedHours) : null
  const hoursPerDay =
    contractedHours != null && contracted.days
      ? contractedHours / contracted.days
      : rotaDays
        ? rotaWeekMins / 60 / rotaDays
        : null

  const bookedDays: BookingDay[] = []
  const bookingViews: HolidayBookingView[] = []
  for (const b of bookings) {
    const start = String(b.startDate) < yearStart ? yearStart : String(b.startDate)
    const end = String(b.endDate) > yearEnd ? yearEnd : String(b.endDate)
    const { deductible, hoursByDate, hours: bookingHours, note } = await deductibleDates(person.id, start, end, hoursPerDay)
    const counts = b.status === "Approved" || b.status === "Pending"
    // 25 Dec / 1 Jan are recognised holidays: never taken from entitlement, even if rostered.
    const chargeable = deductible.filter((d) => !isClosureDay(d))
    for (const date of datesBetween(start, end))
      bookedDays.push({
        date,
        status: b.status,
        deducted: counts && chargeable.includes(date),
        hours: hoursByDate.get(date) ?? 0,
      })
    bookingViews.push({
      id: b.id,
      startDate: String(b.startDate),
      endDate: String(b.endDate),
      status: b.status,
      deductibleDays: chargeable.length,
      deductibleHours:
        chargeable.length === deductible.length
          ? bookingHours
          : Math.round(chargeable.reduce((s, d) => s + (hoursByDate.get(d) ?? 0), 0) * 10000) / 10000,
      note,
      reason: b.reason,
    })
  }

  const workedHoursInYear =
    hours
      .flatMap((h) => (h.days as HoursDay[]) ?? [])
      .filter((d) => d.date >= yearStart && d.date <= asOf)
      .reduce((s, d) => s + workedMinutes(d), 0) / 60

  const closure = closures[0]
  const carriedInHours =
    closure && (!closure.carryExpiresOn || String(closure.carryExpiresOn) >= asOf) ? Number(closure.carriedHours) : 0

  const workedByDate = new Map<string, boolean>()
  for (const d of hours.flatMap((h) => (h.days as HoursDay[]) ?? []))
    workedByDate.set(d.date, (workedByDate.get(d.date) ?? false) || workedMinutes(d) > 0)

  return {
    hoursPerDay,
    workedByDate,
    input: {
      year,
      asOf,
      employedFrom: person.startDate ?? person.apprenticeStartDate,
      leavingDate: person.leavingDate,
      contracted,
      contractedHours,
      carriedInHours,
      bookedDays,
      workedHoursInYear,
    },
    bookings: bookingViews.sort((a, b) => b.startDate.localeCompare(a.startDate)),
  }
}

export type HolidayBookingView = {
  id: number
  startDate: string
  endDate: string
  status: string
  /** Secondary: rostered working days covered. */
  deductibleDays: number
  /** Primary: rostered paid hours deducted. */
  deductibleHours: number
  note: string | null
  reason: string | null
}

export type HolidayRecord = {
  barberId: number
  name: string
  siteName: string | null
  employedFrom: string | null
  leavingDate: string | null
  balance: HolidayBalance
  bookings: HolidayBookingView[]
  /** Per-day rota-driven calculation for bank/public and recognised holidays up to asOf. */
  deductionLedger: LedgerRow[]
  /** Reason confirmations can't be saved yet (preview lock / migration pending), or null. */
  ledgerWriteBlock: string | null
}

/**
 * Rota-driven review of each bank/public and recognised holiday so far this
 * leave year. Rostered hours come from the rota in force ON that date; a day
 * covered by an approved booking is already deducted there.
 */
async function deductionLedgerFor(
  barberId: number,
  year: number,
  asOf: string,
  balance: HolidayBalance,
  bookedDays: BookingDay[],
  hoursPerDay: number | null,
  workedByDate: Map<string, boolean>,
): Promise<LedgerRow[]> {
  const dates = reviewDatesForYear(year).filter((d) => d <= asOf)
  if (!dates.length) return []
  const [rota, stored] = await Promise.all([rotaMinutesFor(barberId, dates), absenceReasonsFor(barberId, year)])
  const storedBy = new Map(stored.map((s) => [s.date, s]))
  const days: DayInput[] = dates.map((date) => {
    const booking = bookedDays.find((b) => b.date === date && b.status === "Approved")
    const s = storedBy.get(date)
    const rosteredHours = rota ? (rota.get(date) ?? 0) / 60 : dayOfWeek(date) === 0 ? 0 : (hoursPerDay ?? 0)
    return {
      date,
      rosteredHours,
      rotaSource: rota ? "Rota in force on the day" : "No rota: contracted hours/day (HR to check)",
      worked: workedByDate.has(date) ? workedByDate.get(date)! : null,
      reason: s?.reason ?? (booking ? "holiday" : null),
      confirmedByName: s?.confirmedByName ?? (booking ? "Approved holiday booking" : null),
      confirmedAt: s?.confirmedAt ?? null,
      snapshotHours: s && s.hoursDeducted > 0 ? s.hoursDeducted : null,
      coveredByBooking: !!booking?.deducted,
    }
  })
  // Opening balance excludes deductions already stored for these days, so the ledger re-applies them in order.
  const storedDeducted = stored.reduce((t, s) => t + s.hoursDeducted, 0)
  return buildDeductionLedger(
    "employed",
    {
      accruedHours: balance.accruedHours,
      carriedInHours: balance.carriedInHours,
      takenHours: balance.takenHours - storedDeducted,
      approvedAheadHours: balance.bookedAheadHours,
      pendingReservedHours: balance.pendingHours,
    },
    days,
  )
}

async function personRow(barberId: number): Promise<PersonRow | null> {
  const [p] = await db
    .select({
      id: barbers.id,
      name: barbers.name,
      siteName: sites.name,
      startDate: barbers.startDate,
      apprenticeStartDate: barbers.apprenticeStartDate,
      leavingDate: barbers.leavingDate,
    })
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .where(eq(barbers.id, barberId))
  if (!p) return null
  return {
    ...p,
    startDate: p.startDate ? String(p.startDate) : null,
    apprenticeStartDate: p.apprenticeStartDate ? String(p.apprenticeStartDate) : null,
    leavingDate: p.leavingDate ? String(p.leavingDate) : null,
  }
}

export async function getHolidayRecord(barberId: number, asOf: string): Promise<HolidayRecord | null> {
  const person = await personRow(barberId)
  if (!person) return null
  const year = Number(asOf.slice(0, 4))
  const { input, bookings, hoursPerDay, workedByDate } = await loadInputs(person, year, asOf)
  const base = holidayBalance(input)
  const storedTaken = (await absenceReasonsFor(barberId, year)).reduce((t, s) => t + s.hoursDeducted, 0)
  // Confirmed bank-holiday deductions (not via a booking) also come off the balance.
  const balance: HolidayBalance = storedTaken
    ? {
        ...base,
        takenHours: base.takenHours + storedTaken,
        remainingAccruedHours: base.remainingAccruedHours == null ? null : base.remainingAccruedHours - storedTaken,
        remainingYearHours: base.remainingYearHours == null ? null : base.remainingYearHours - storedTaken,
      }
    : base
  const [deductionLedger, ledgerWriteBlock] = await Promise.all([
    deductionLedgerFor(barberId, year, asOf, balance, input.bookedDays, hoursPerDay, workedByDate),
    confirmationWriteBlock().then(async (b) => b ?? ((await absenceReasonSchemaReady()) ? null : CONFIRM_MIGRATION_PENDING)),
  ])
  return {
    barberId,
    name: person.name,
    siteName: person.siteName,
    employedFrom: input.employedFrom,
    leavingDate: person.leavingDate,
    balance,
    bookings,
    deductionLedger,
    ledgerWriteBlock,
  }
}

/** Every active apprentice's holiday record, for the HR overview. */
export async function getApprenticeHolidayRecords(asOf: string): Promise<HolidayRecord[]> {
  const rows = await db
    .select({ id: barbers.id })
    .from(barbers)
    .where(and(eq(barbers.isApprentice, true), eq(barbers.active, true)))
  const out: HolidayRecord[] = []
  for (const r of rows) {
    const rec = await getHolidayRecord(r.id, asOf)
    if (rec) out.push(rec)
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Re-run the accrual check when a manager approves a pending apprentice
 * holiday. The request is already counted as pending in the balance, so its
 * own hours are added back first — otherwise it would be counted twice.
 */
export async function approvalAccrualCheck(barberId: number, start: string, end: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const [record, policy] = await Promise.all([getHolidayRecord(barberId, start), getHolidayPolicy(start)])
  if (!record) return { ok: false, error: "Couldn't find this person's holiday record." }
  const dates = await deductibleDates(barberId, start, end, record.balance.hoursPerDay)
  const b = record.balance
  const check = checkBookingForApproval(
    {
      ...b,
      remainingYearHours: b.remainingYearHours == null ? null : b.remainingYearHours + dates.hours,
      remainingAccruedHours: b.remainingAccruedHours == null ? null : b.remainingAccruedHours + dates.hours,
    },
    dates.hours,
    { ...policy, overdraw: "block" },
  )
  return check.allowed ? { ok: true } : { ok: false, error: `Can't approve. ${check.error}` }
}
