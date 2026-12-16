import "server-only"
import { and, asc, desc, eq, gte, inArray, lt } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  apprenticeRotaChanges,
  apprenticeRotaPatterns,
  apprenticeWageRecords,
  apprenticeWeeklyHours,
  barbers,
  barberPayRates,
  leaveRequests,
  sicknessAbsences,
  sspRates,
} from "@/lib/db/schema"
import { workedMinutes, type HoursDay } from "@/lib/hours-shared"
import { dayOfWeek, paidMinutes, shiftMinutes, weekDates } from "@/lib/rota-shared"
import type { WageLine } from "@/lib/wages-shared"
import {
  PIW_LINK_DAYS,
  QUALIFYING_SOURCE_LABEL,
  SSP_STATUS_LABEL,
  averageWeeklyEarnings,
  daysApart,
  priceSspWeek,
  resolveQualifyingWeek,
  sspRuleInForce,
  type QualifyingContext,
  type SspDayStatus,
} from "@/lib/ssp-shared"

export type SicknessPeriod = {
  leaveRequestId: number
  start: string
  end: string
  confirmed: boolean
}

/** All recorded sickness for a person, with whether it has been confirmed. */
export async function getSicknessPeriods(barberId: number): Promise<SicknessPeriod[]> {
  const rows = await db
    .select({
      id: leaveRequests.id,
      start: leaveRequests.startDate,
      end: leaveRequests.endDate,
      confirmedAt: sicknessAbsences.confirmedAt,
    })
    .from(leaveRequests)
    .leftJoin(sicknessAbsences, eq(sicknessAbsences.leaveRequestId, leaveRequests.id))
    .where(
      and(
        eq(leaveRequests.barberId, barberId),
        eq(leaveRequests.kind, "sickness"),
        inArray(leaveRequests.status, ["Recorded", "Approved"]),
      ),
    )
    .orderBy(asc(leaveRequests.startDate))
  return rows.map((r) => ({
    leaveRequestId: r.id,
    start: String(r.start),
    end: String(r.end),
    confirmed: r.confirmedAt != null,
  }))
}

/** First day of the linked sickness chain that `date` falls in. */
export function chainStartFor(periods: SicknessPeriod[], date: string): string {
  const before = periods.filter((p) => p.start <= date).sort((a, b) => a.start.localeCompare(b.start))
  let start = date
  let prevStart: string | null = null
  for (let i = before.length - 1; i >= 0; i--) {
    const p = before[i]
    if (prevStart == null) {
      start = p.start
      prevStart = p.start
      continue
    }
    if (daysApart(p.end, prevStart) - 1 <= PIW_LINK_DAYS) {
      start = p.start
      prevStart = p.start
    } else break
  }
  return start
}

const HISTORY_WEEKS = 8

/** Everything needed to decide which days of a week are qualifying days. */
export async function loadQualifyingContext(barberId: number, weekEnding: string): Promise<QualifyingContext> {
  const dates = weekDates(weekEnding)
  const [patterns, changes, history] = await Promise.all([
    db.select().from(apprenticeRotaPatterns).where(eq(apprenticeRotaPatterns.barberId, barberId)),
    db
      .select()
      .from(apprenticeRotaChanges)
      .where(and(eq(apprenticeRotaChanges.barberId, barberId), inArray(apprenticeRotaChanges.date, dates))),
    db
      .select({ days: apprenticeWeeklyHours.days })
      .from(apprenticeWeeklyHours)
      .where(
        and(
          eq(apprenticeWeeklyHours.barberId, barberId),
          eq(apprenticeWeeklyHours.status, "confirmed"),
          lt(apprenticeWeeklyHours.weekEnding, weekEnding),
        ),
      )
      .orderBy(desc(apprenticeWeeklyHours.weekEnding))
      .limit(HISTORY_WEEKS),
  ])
  const shiftPaid = (s: { start: string; end: string } | null | undefined) => (s ? paidMinutes(shiftMinutes(s)) : 0)
  const sorted = [...patterns].sort(
    (a, b) =>
      String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)) || a.createdAt.getTime() - b.createdAt.getTime(),
  )
  const liveRotaMins: Record<string, number | null> = {}
  for (const date of dates) {
    const change = changes.filter((c) => String(c.date) === date).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
    if (change) {
      liveRotaMins[date] = change.startTime && change.endTime ? shiftPaid({ start: change.startTime, end: change.endTime }) : 0
      continue
    }
    const inForce = sorted.filter((p) => String(p.effectiveFrom) <= date).at(-1)
    liveRotaMins[date] = inForce ? shiftPaid(inForce.days[dayOfWeek(date)]) : null
  }
  const firstPatternMins = sorted.length ? sorted[0].days.map((s) => shiftPaid(s)) : null
  const counts = [0, 0, 0, 0, 0, 0, 0]
  for (const h of history)
    for (const d of (h.days as HoursDay[]) ?? []) if (workedMinutes(d) > 0) counts[dayOfWeek(d.date)]++
  const historyWeekdays = history.length
    ? counts.flatMap((n, i) => (n * 2 >= history.length && n > 0 ? [i] : []))
    : []
  return { liveRotaMins, firstPatternMins, historyWeekdays }
}

export async function resolveWeekQualifying(barberId: number, weekEnding: string, days: HoursDay[]) {
  const ctx = await loadQualifyingContext(barberId, weekEnding)
  return resolveQualifyingWeek(days, ctx)
}

export type WeekQualifying = Awaited<ReturnType<typeof resolveWeekQualifying>>

/**
 * Turn the sick days in a confirmed hours week into SSP wage lines, using the
 * SSP rule in force, average weekly earnings and the linked-period history.
 */
export async function sspLinesForWeek(
  barberId: number,
  weekEnding: string,
  days: HoursDay[],
  qualifying?: WeekQualifying,
): Promise<{ lines: WageLine[]; issues: string[] }> {
  const sickDays = days.filter((d) => d.kind === "sickness")
  if (!sickDays.length) return { lines: [], issues: [] }

  const [periods, rules] = await Promise.all([
    getSicknessPeriods(barberId),
    db.select().from(sspRates),
  ])
  const firstSick = sickDays.map((d) => d.date).sort()[0]
  const chainStart = chainStartFor(periods, firstSick)
  const rule = sspRuleInForce(rules, firstSick)
  const issues: string[] = []

  const earlier = await db
    .select({ weekEnding: apprenticeWageRecords.weekEnding, grossPay: apprenticeWageRecords.grossPay, lines: apprenticeWageRecords.lines })
    .from(apprenticeWageRecords)
    .where(and(eq(apprenticeWageRecords.barberId, barberId), lt(apprenticeWageRecords.weekEnding, weekEnding)))
    .orderBy(desc(apprenticeWageRecords.weekEnding))

  // AWE: gross pay (excluding any SSP) of the weeks ending before the chain began.
  const aweWeeks = earlier
    .filter((r) => String(r.weekEnding) < chainStart && r.grossPay != null)
    .map((r) => {
      const ssp = ((r.lines as WageLine[]) ?? []).filter((l) => l.kind === "ssp").reduce((s, l) => s + (l.amount ?? 0), 0)
      return Number(r.grossPay) - ssp
    })
  let awe = rule ? averageWeeklyEarnings(aweWeeks, rule.aweWeeks) : null
  if (rule && aweWeeks.length < rule.aweWeeks && awe != null)
    issues.push(`SSP used ${aweWeeks.length} week(s) of earnings history instead of ${rule.aweWeeks}.`)
  if (awe == null) {
    // New starter: fall back to contracted weekly pay.
    const [rate] = await db
      .select()
      .from(barberPayRates)
      .where(eq(barberPayRates.barberId, barberId))
      .orderBy(desc(barberPayRates.effectiveFrom))
      .limit(1)
    if (rate?.contractedHours) {
      awe = Math.round(Number(rate.hourlyRate) * Number(rate.contractedHours) * 100) / 100
      issues.push("SSP used contracted weekly pay because there is no earlier earnings history.")
    }
  }

  // Earlier SSP days in the same linked chain.
  let priorQualifyingInPiw = 0
  let priorPaidDays = 0
  for (const r of earlier) {
    for (const l of (r.lines as WageLine[]) ?? []) {
      if (l.kind !== "ssp" || l.date < chainStart) continue
      if (l.sspStatus !== "not-qualifying") priorQualifyingInPiw++
      if (l.sspStatus === "ssp") priorPaidDays++
    }
  }

  const confirmedOn = (date: string) =>
    periods.some((p) => p.start <= date && p.end >= date && p.confirmed)
  const week = qualifying ?? (await resolveWeekQualifying(barberId, weekEnding, days))
  const qualifyingDaysPerWeek = week.count
  for (const d of sickDays) {
    const q = week.byDate.get(d.date)
    if (q?.qualifying && q.source !== "hours-sheet")
      issues.push(`${d.date} counted as a qualifying day: ${QUALIFYING_SOURCE_LABEL[q.source]}.`)
  }

  const results = priceSspWeek({
    days: sickDays.map((d) => ({
      date: d.date,
      qualifying: week.byDate.get(d.date)?.qualifying ?? false,
      confirmed: confirmedOn(d.date),
    })),
    rule,
    awe,
    qualifyingDaysPerWeek,
    priorQualifyingInPiw,
    priorPaidDays,
  })

  const blocking: SspDayStatus[] = ["no-rule", "no-earnings"]
  const lines: WageLine[] = results.map((r) => ({
    date: r.date,
    kind: "ssp",
    sspStatus: r.status,
    qualifyingSource: week.byDate.get(r.date)?.source ?? "none",
    paidMins: 0,
    hourlyRate: null,
    amount: blocking.includes(r.status) ? null : r.amount,
    band: null,
    minimumRate: null,
    below: false,
  }))
  const unconfirmed = results.filter((r) => r.status === "unconfirmed").length
  if (unconfirmed)
    issues.push(`${unconfirmed} sick day(s) unpaid until a manager confirms the absence.`)
  for (const s of blocking)
    if (results.some((r) => r.status === s)) issues.push(`${SSP_STATUS_LABEL[s]}.`)
  return { lines, issues }
}

export type SicknessRow = {
  leaveRequestId: number
  barberId: number
  name: string
  start: string
  end: string
  days: number
  reason: string | null
  evidence: string
  fitNoteFrom: string | null
  fitNoteTo: string | null
  confirmedAt: string | null
  confirmedByName: string | null
}

/** Sickness absences for the given apprentices, newest first. */
export async function getSicknessRows(barberIds: number[], since: string): Promise<SicknessRow[]> {
  if (!barberIds.length) return []
  const rows = await db
    .select({
      id: leaveRequests.id,
      barberId: leaveRequests.barberId,
      name: barbers.name,
      start: leaveRequests.startDate,
      end: leaveRequests.endDate,
      days: leaveRequests.days,
      reason: leaveRequests.reason,
      evidence: sicknessAbsences.evidence,
      fitNoteFrom: sicknessAbsences.fitNoteFrom,
      fitNoteTo: sicknessAbsences.fitNoteTo,
      confirmedAt: sicknessAbsences.confirmedAt,
      confirmedByName: sicknessAbsences.confirmedByName,
    })
    .from(leaveRequests)
    .innerJoin(barbers, eq(barbers.id, leaveRequests.barberId))
    .leftJoin(sicknessAbsences, eq(sicknessAbsences.leaveRequestId, leaveRequests.id))
    .where(
      and(
        inArray(leaveRequests.barberId, barberIds),
        eq(leaveRequests.kind, "sickness"),
        inArray(leaveRequests.status, ["Recorded", "Approved"]),
        gte(leaveRequests.endDate, since),
      ),
    )
    .orderBy(desc(leaveRequests.startDate))
  return rows.map((r) => ({
    leaveRequestId: r.id,
    barberId: r.barberId,
    name: r.name,
    start: String(r.start),
    end: String(r.end),
    days: r.days,
    reason: r.reason,
    evidence: r.evidence ?? "none",
    fitNoteFrom: r.fitNoteFrom ? String(r.fitNoteFrom) : null,
    fitNoteTo: r.fitNoteTo ? String(r.fitNoteTo) : null,
    confirmedAt: r.confirmedAt ? r.confirmedAt.toISOString() : null,
    confirmedByName: r.confirmedByName,
  }))
}

export async function getSspRules() {
  const rows = await db.select().from(sspRates).orderBy(desc(sspRates.effectiveFrom), desc(sspRates.createdAt))
  return rows.map((r) => ({
    id: r.id,
    effectiveFrom: String(r.effectiveFrom),
    weeklyRate: Number(r.weeklyRate),
    awePercent: r.awePercent,
    waitingDays: r.waitingDays,
    lowerEarningsLimit: r.lowerEarningsLimit == null ? null : Number(r.lowerEarningsLimit),
    maxWeeks: r.maxWeeks,
    aweWeeks: r.aweWeeks,
    note: r.note,
    createdByName: r.createdByName,
  }))
}
export type SspRuleView = Awaited<ReturnType<typeof getSspRules>>[number]
