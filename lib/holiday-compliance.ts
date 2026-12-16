import "server-only"
import { balanceAtRisk, fmtHours, fmtHoursWithDays } from "@/lib/holiday-shared"
import { getApprenticeHolidayRecords, getHolidayPolicy, holidaySchemaReady } from "@/lib/holiday"
import { addDaysIso, weekEndingFor } from "@/lib/rota-shared"
import { fmtDay } from "@/lib/pay-shared"
import type { IssueKind } from "@/lib/compliance-shared"
import type { WageLine } from "@/lib/wages-shared"

type HolidayFinding = {
  dedupeKey: string
  barberId: number
  weekEnding: string | null
  kind: IssueKind
  title: string
  detail: string | null
}

type WageWeek = { barberId: number; weekEnding: string; lines: WageLine[] }

/** How soon an unapproved holiday must be decided before it's flagged. */
const UNAPPROVED_ALERT_DAYS = 7
/** How far back to look for holiday taken but not paid. */
const UNPAID_LOOKBACK_DAYS = 56

/**
 * Holiday checks for every active apprentice: overdrawn balance, missing
 * contracted pattern, undecided bookings, balance at risk of being lost, and
 * holiday taken in a priced week without a holiday pay line.
 * Returns nothing until the stage-7 tables exist.
 */
export async function holidayFindings(today: string, wages: WageWeek[]): Promise<HolidayFinding[]> {
  if (!(await holidaySchemaReady())) return []
  const [records, policy] = await Promise.all([getApprenticeHolidayRecords(today), getHolidayPolicy(today)])
  const out: HolidayFinding[] = []
  const year = Number(today.slice(0, 4))

  for (const rec of records) {
    const b = rec.balance
    if (b.contracted.days == null || b.contractedHours == null)
      out.push({
        dedupeKey: `holiday-pattern-missing:${rec.barberId}`,
        barberId: rec.barberId,
        weekEnding: null,
        kind: "holiday-pattern-missing",
        title: `${rec.name} has no contracted weekly hours or days`,
        detail: "Statutory holiday entitlement (in hours) can't be worked out. Set contracted weekly hours in Hourly Pay and contracted days (or a rota pattern).",
      })

    if (b.remainingAccruedHours != null && b.remainingAccruedHours < -0.004)
      out.push({
        dedupeKey: `holiday-overdrawn:${rec.barberId}:${year}`,
        barberId: rec.barberId,
        weekEnding: null,
        kind: "holiday-overdrawn",
        title: `${rec.name} has used ${fmtHoursWithDays(-b.remainingAccruedHours, b.hoursPerDay)} more statutory holiday than accrued`,
        detail: `Accrued ${fmtHours(b.accruedHours ?? 0)}, taken ${fmtHours(b.takenHours)}, booked ahead ${fmtHours(
          b.bookedAheadHours,
        )}. Any deduction from final pay needs a written agreement.`,
      })

    if (balanceAtRisk(b, today, policy))
      out.push({
        dedupeKey: `holiday-at-risk:${rec.barberId}:${year}`,
        barberId: rec.barberId,
        weekEnding: null,
        kind: "holiday-at-risk",
        title: `${rec.name} has ${fmtHoursWithDays(b.remainingYearHours ?? 0, b.hoursPerDay)} statutory holiday left this year`,
        detail: "Encourage booking before year end. Anything above the carry-over limit will be lost.",
      })

    const alertBy = addDaysIso(today, UNAPPROVED_ALERT_DAYS)
    for (const bk of rec.bookings) {
      if (bk.status === "Pending" && bk.startDate <= alertBy)
        out.push({
          dedupeKey: `holiday-unapproved:${bk.id}`,
          barberId: rec.barberId,
          weekEnding: null,
          kind: "holiday-unapproved",
          title: `${rec.name}'s holiday from ${fmtDay(bk.startDate)} is still waiting for a decision`,
          detail: "Approve or decline it so the rota and pay are right.",
        })

      if (
        bk.status === "Approved" &&
        bk.deductibleHours > 0 &&
        bk.endDate < today &&
        bk.endDate >= addDaysIso(today, -UNPAID_LOOKBACK_DAYS)
      ) {
        const weeks = new Set([weekEndingFor(bk.startDate), weekEndingFor(bk.endDate)])
        const priced = wages.filter((w) => w.barberId === rec.barberId && weeks.has(w.weekEnding))
        if (!priced.length) continue
        const paid = priced.some((w) =>
          w.lines.some((l) => l.kind === "holiday" && l.date >= bk.startDate && l.date <= bk.endDate),
        )
        if (!paid)
          out.push({
            dedupeKey: `holiday-unpaid:${bk.id}`,
            barberId: rec.barberId,
            weekEnding: weekEndingFor(bk.endDate),
            kind: "holiday-unpaid",
            title: `${rec.name}'s holiday ${fmtDay(bk.startDate)}–${fmtDay(bk.endDate)} has no holiday pay`,
            detail: "Mark the days as holiday on the hours sheet, then recalculate the week.",
          })
      }
    }
  }
  return out
}
