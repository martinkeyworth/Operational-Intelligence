import "server-only"
import { and, asc, desc, eq, inArray, lt } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  apprenticeWagePayments,
  apprenticeWageRecords,
  apprenticeWeeklyHours,
  barberPayRates,
  barbers,
  minimumWageRates,
  sites,
} from "@/lib/db/schema"
import { londonToday } from "@/lib/pay-rates"
import { isPayrollLocked } from "@/lib/payroll-lock-shared"
import { resolveWeekQualifying, sspLinesForWeek } from "@/lib/ssp"
import { addDaysIso } from "@/lib/rota-shared"
import { dayPaidMinutes, holidayMinutes, type HoursDay } from "@/lib/hours-shared"
import { HOLIDAY_PAY_REFERENCE_WEEKS, holidayHourlyRate, holidayLineAmount } from "@/lib/holiday-shared"
import {
  WAGE_DUE_AFTER_DAYS,
  checkMinimumWage,
  doublePaidDates,
  wageTotals,
  type BandProfile,
  wageStatus,
  type WageLine,
  type WagePayment,
  type WageView, isOwed } from "@/lib/wages-shared"

const round2 = (n: number) => Math.round(n * 100) / 100

type Dated = { effectiveFrom: string | Date; createdAt: Date }
function inForceOn<T extends Dated>(rows: T[], date: string): T | null {
  let best: T | null = null
  for (const r of rows) {
    if (String(r.effectiveFrom) > date) continue
    if (
      !best ||
      String(r.effectiveFrom) > String(best.effectiveFrom) ||
      (String(r.effectiveFrom) === String(best.effectiveFrom) && r.createdAt > best.createdAt)
    )
      best = r
  }
  return best
}

/**
 * Price each paid day at the hourly rate in force that day and check it
 * against the minimum wage for the band the apprentice was in that day.
 */
export async function priceWeek(barberId: number, days: HoursDay[]) {
  const [[person], rates, minimums] = await Promise.all([
    db
      .select({
        dateOfBirth: barbers.dateOfBirth,
        isApprentice: barbers.isApprentice,
        apprenticeStartDate: barbers.apprenticeStartDate,
      })
      .from(barbers)
      .where(eq(barbers.id, barberId)),
    db.select().from(barberPayRates).where(eq(barberPayRates.barberId, barberId)),
    db.select().from(minimumWageRates),
  ])
  const profile = {
    dateOfBirth: person?.dateOfBirth ? String(person.dateOfBirth) : null,
    isApprentice: person?.isApprentice ?? true,
    apprenticeStartDate: person?.apprenticeStartDate ? String(person.apprenticeStartDate) : null,
  }

  const weekEnding = days.map((d) => d.date).sort().at(-1) ?? ""
  const qualifying = await resolveWeekQualifying(barberId, weekEnding, days)
  const extraIssues: string[] = []

  // Holiday pay: hours taken x average hourly rate (worked pay / worked hours
  // over up to 52 earlier paid weeks).
  let holidayRate: ReturnType<typeof holidayHourlyRate> | null = null
  if (days.some((d) => d.kind === "holiday")) {
    const earlier = await db
      .select({ lines: apprenticeWageRecords.lines })
      .from(apprenticeWageRecords)
      .where(and(eq(apprenticeWageRecords.barberId, barberId), lt(apprenticeWageRecords.weekEnding, weekEnding)))
      .orderBy(desc(apprenticeWageRecords.weekEnding))
      .limit(HOLIDAY_PAY_REFERENCE_WEEKS * 2)
    const weeksNewestFirst = earlier.map((r) => {
      const lines = (r.lines as WageLine[]) ?? []
      const workedMins = lines.filter((l) => l.kind === "worked").reduce((s, l) => s + (l.paidMins ?? 0), 0)
      return { pay: wageTotals(lines).worked, hours: workedMins / 60 }
    })
    const firstHoliday = days.find((d) => d.kind === "holiday")!
    const rate = inForceOn(rates, firstHoliday.date)
    holidayRate = holidayHourlyRate({ weeksNewestFirst, hourlyRate: rate ? Number(rate.hourlyRate) : null })
    if (holidayRate.note) extraIssues.push(holidayRate.note)
  }

  const pricedLines: WageLine[] = []
  for (const day of days) {
    const rate = inForceOn(rates, day.date)
    const hourlyRate = rate ? Number(rate.hourlyRate) : null
    if (day.kind === "holiday") {
      const holidayMins = holidayMinutes(day)
      const amount = holidayRate ? holidayLineAmount(holidayMins / 60, holidayRate) : null
      pricedLines.push({
        date: day.date,
        kind: "holiday",
        paidMins: holidayMins,
        hourlyRate: holidayRate?.hourlyRate ?? hourlyRate,
        amount,
        band: null,
        minimumRate: null,
        below: false,
      })
      continue
    }
    const paidMins = dayPaidMinutes(day)
    if (paidMins <= 0) continue
    pricedLines.push({
      date: day.date,
      kind: "worked",
      paidMins,
      hourlyRate,
      amount: hourlyRate == null ? null : round2((paidMins / 60) * hourlyRate),
      band: null,
      minimumRate: null,
      below: false,
    })
  }
  const checkedWage = checkMinimumWage(pricedLines, profile, minimums)
  const ssp = await sspLinesForWeek(barberId, weekEnding, days, qualifying)
  let lines = [...checkedWage.lines, ...ssp.lines].sort((a, b) => a.date.localeCompare(b.date))
  const issues = [...checkedWage.issues, ...extraIssues, ...ssp.issues]
  const belowMinimum = checkedWage.belowMinimum

  const doubled = doublePaidDates(lines)
  if (doubled.length) {
    issues.push(`Paid twice on ${doubled.join(", ")} — a day can be worked, holiday or sick, not two. Fix the hours sheet.`)
    lines = lines.map((l) => (doubled.includes(l.date) ? { ...l, amount: null } : l))
  }

  const priced = lines.every((l) => l.amount != null)
  const grossPay = priced ? round2(lines.reduce((s, l) => s + (l.amount ?? 0), 0)) : null
  return {
    lines,
    grossPay,
    issues,
    belowMinimum,
    paidMins: lines.reduce((s, l) => s + l.paidMins, 0),
  }
}

async function bandProfile(barberId: number): Promise<BandProfile> {
  const [person] = await db
    .select({
      dateOfBirth: barbers.dateOfBirth,
      isApprentice: barbers.isApprentice,
      apprenticeStartDate: barbers.apprenticeStartDate,
    })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  return {
    dateOfBirth: person?.dateOfBirth ? String(person.dateOfBirth) : null,
    isApprentice: person?.isApprentice ?? true,
    apprenticeStartDate: person?.apprenticeStartDate ? String(person.apprenticeStartDate) : null,
  }
}

/**
 * Refresh only the minimum-wage check (band, minimum, issues) on stored wage
 * records — e.g. after HR adds a minimum-wage rate or a date of birth. Hours,
 * hourly rates, amounts, gross pay and payments are left exactly as they are.
 */
export async function recheckMinimumWage(barberId?: number): Promise<number> {
  const [records, minimums] = await Promise.all([
    barberId == null
      ? db.select().from(apprenticeWageRecords)
      : db.select().from(apprenticeWageRecords).where(eq(apprenticeWageRecords.barberId, barberId)),
    db.select().from(minimumWageRates),
  ])
  const profiles = new Map<number, BandProfile>()
  let changed = 0
  for (const r of records) {
    if (isPayrollLocked(r)) continue
    if (!profiles.has(r.barberId)) profiles.set(r.barberId, await bandProfile(r.barberId))
    const result = checkMinimumWage((r.lines as WageLine[]) ?? [], profiles.get(r.barberId)!, minimums)
    const same =
      JSON.stringify(result.lines) === JSON.stringify(r.lines) &&
      JSON.stringify(result.issues) === JSON.stringify(r.issues) &&
      result.belowMinimum === r.belowMinimum
    if (same) continue
    await db
      .update(apprenticeWageRecords)
      .set({ lines: result.lines, issues: result.issues, belowMinimum: result.belowMinimum })
      .where(eq(apprenticeWageRecords.id, r.id))
    changed++
  }
  return changed
}

/** Create or refresh the wage record for a confirmed hours week. */
export async function calculateWageRecord(hoursId: number): Promise<void> {
  const [hours] = await db.select().from(apprenticeWeeklyHours).where(eq(apprenticeWeeklyHours.id, hoursId))
  if (!hours || hours.status !== "confirmed") return
  const weekEnding = String(hours.weekEnding)
  const priced = await priceWeek(hours.barberId, hours.days as HoursDay[])
  const [existing] = await db
    .select()
    .from(apprenticeWageRecords)
    .where(and(eq(apprenticeWageRecords.barberId, hours.barberId), eq(apprenticeWageRecords.weekEnding, weekEnding)))
  if (existing && isPayrollLocked(existing)) {
    // Payroll figures stand; only the hours-sheet calculation shown beside them is refreshed.
    await db
      .update(apprenticeWageRecords)
      .set({
        hoursId: hours.id,
        calculatedPaidMins: priced.paidMins,
        calculatedGrossPay: priced.grossPay == null ? null : priced.grossPay.toFixed(2),
        calculatedLines: priced.lines,
      })
      .where(eq(apprenticeWageRecords.id, existing.id))
    return
  }
  const values = {
    hoursId: hours.id,
    paidMins: priced.paidMins,
    grossPay: priced.grossPay == null ? null : priced.grossPay.toFixed(2),
    lines: priced.lines,
    issues: priced.issues,
    belowMinimum: priced.belowMinimum,
    dueDate: addDaysIso(weekEnding, WAGE_DUE_AFTER_DAYS),
    calculatedAt: new Date(),
  }
  await db
    .insert(apprenticeWageRecords)
    .values({ barberId: hours.barberId, weekEnding, ...values })
    .onConflictDoUpdate({
      target: [apprenticeWageRecords.barberId, apprenticeWageRecords.weekEnding],
      set: values,
    })
}

function toPayment(p: typeof apprenticeWagePayments.$inferSelect): WagePayment {
  return {
    id: p.id,
    amount: Number(p.amount),
    paidOn: String(p.paidOn),
    method: p.method === "cash" ? "cash" : "bank",
    bankReference: p.bankReference,
    note: p.note,
    recordedByName: p.recordedByName,
    createdAt: p.createdAt.toISOString(),
  }
}

function toView(
  r: typeof apprenticeWageRecords.$inferSelect,
  payments: WagePayment[],
  hoursConfirmed: boolean,
  today: string,
): WageView {
  const grossPay = r.grossPay == null ? null : Number(r.grossPay)
  const paidTotal = round2(payments.reduce((s, p) => s + p.amount, 0))
  const balance = grossPay == null ? null : round2(grossPay - paidTotal)
  const dueDate = String(r.dueDate)
  return {
    id: r.id,
    barberId: r.barberId,
    weekEnding: String(r.weekEnding),
    paidMins: r.paidMins,
    grossPay,
    lines: r.lines as WageLine[],
    issues: r.issues,
    belowMinimum: r.belowMinimum,
    dueDate,
    calculatedAt: r.calculatedAt.toISOString(),
    paidTotal,
    balance,
    payments,
    hoursConfirmed,
    status: wageStatus({ grossPay, paidTotal, balance, dueDate, today }),
    payrollLocked: isPayrollLocked(r),
    payrollSource: r.payrollSource ?? null,
    calculatedGrossPay: r.calculatedGrossPay == null ? null : Number(r.calculatedGrossPay),
  }
}

async function loadViews(records: (typeof apprenticeWageRecords.$inferSelect)[]): Promise<WageView[]> {
  if (!records.length) return []
  const ids = records.map((r) => r.id)
  const hoursIds = records.map((r) => r.hoursId)
  const [payments, hours] = await Promise.all([
    db
      .select()
      .from(apprenticeWagePayments)
      .where(inArray(apprenticeWagePayments.wageRecordId, ids))
      .orderBy(asc(apprenticeWagePayments.paidOn), asc(apprenticeWagePayments.createdAt)),
    db
      .select({ id: apprenticeWeeklyHours.id, status: apprenticeWeeklyHours.status })
      .from(apprenticeWeeklyHours)
      .where(inArray(apprenticeWeeklyHours.id, hoursIds)),
  ])
  const confirmed = new Set(hours.filter((h) => h.status === "confirmed").map((h) => h.id))
  const today = londonToday()
  return records.map((r) =>
    toView(
      r,
      payments.filter((p) => p.wageRecordId === r.id).map(toPayment),
      confirmed.has(r.hoursId),
      today,
    ),
  )
}

export async function getWageView(barberId: number, weekEnding: string): Promise<WageView | null> {
  const rows = await db
    .select()
    .from(apprenticeWageRecords)
    .where(and(eq(apprenticeWageRecords.barberId, barberId), eq(apprenticeWageRecords.weekEnding, weekEnding)))
  const [view] = await loadViews(rows)
  return view ?? null
}

export async function getWageViewsForWeek(weekEnding: string): Promise<Map<number, WageView>> {
  const rows = await db.select().from(apprenticeWageRecords).where(eq(apprenticeWageRecords.weekEnding, weekEnding))
  const views = await loadViews(rows)
  return new Map(views.map((v) => [v.barberId, v]))
}

export type OutstandingWage = WageView & { name: string; siteName: string; active: boolean }

/** Every wage still owed (or unpriced), across all weeks — including leavers. */
export async function getOutstandingWages(): Promise<OutstandingWage[]> {
  const rows = await db
    .select({ record: apprenticeWageRecords, name: barbers.name, siteName: sites.name, active: barbers.active })
    .from(apprenticeWageRecords)
    .innerJoin(barbers, eq(barbers.id, apprenticeWageRecords.barberId))
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .orderBy(desc(apprenticeWageRecords.weekEnding))
  const views = await loadViews(rows.map((r) => r.record))
  return views
    .map((v, i) => ({ ...v, name: rows[i].name, siteName: rows[i].siteName ?? "No site", active: rows[i].active }))
    .filter((v) => isOwed(v.status))
}
