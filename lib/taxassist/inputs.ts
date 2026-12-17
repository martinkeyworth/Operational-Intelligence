import "server-only"
// Read-only loader: builds RunInputs for a pay week from live data.
// SELECT statements only. Nothing here writes to the database.
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { addDaysIso, dayOfWeek, paidMinutes, shiftMinutes } from "@/lib/rota-shared"
import type { EmploymentValue, PayBasisValue, PayWeek, PersonInput, RunInputs } from "@/lib/taxassist/run-shared"

type Row = Record<string, unknown>
async function rows(q: SQL): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}
const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number(v))

type Shift = { start: string; end: string } | null
const shiftPaid = (s: Shift | undefined) => (s && s.start && s.end ? paidMinutes(shiftMinutes(s)) : 0)

/** How many weeks of pay history feed holiday pay (52) and SSP AWE (rule aweWeeks, max 8). */
const HISTORY_WEEKS = 52

export async function loadRunInputs(week: PayWeek): Promise<RunInputs> {
  const dates = week.dates
  const historyFrom = addDaysIso(week.weekStart, -7 * HISTORY_WEEKS)
  const sicknessFrom = addDaysIso(week.weekStart, -56)

  const [hasHistory] = await rows(sql`select to_regclass('public.person_attribute_history') is not null as ok`)

  const [people, history, rates, patterns, changes, leave, ssp, minimum, wages] = await Promise.all([
    rows(sql`
      select b.id, b.name, b.active, b.is_apprentice, b.apprentice_start_date, b.date_of_birth, b.leaving_date, s.name as site_name
      from barbers b left join sites s on s.id = b.site_id
      order by b.id`),
    hasHistory?.ok
      ? rows(sql`
          select barber_id, attr, value, effective_from from person_attribute_history
          where attr in ('employmentType', 'payBasis') order by effective_from, id`)
      : Promise.resolve([] as Row[]),
    rows(sql`select barber_id, hourly_rate, contracted_hours, effective_from from barber_pay_rates order by effective_from, created_at`),
    rows(sql`select barber_id, effective_from, days from apprentice_rota_patterns order by effective_from, created_at`),
    rows(sql`
      select barber_id, date, start_time, end_time from apprentice_rota_changes
      where date between ${week.weekStart} and ${week.weekEnd} order by created_at`),
    rows(sql`
      select l.id, l.barber_id, l.kind, l.status, l.start_date, l.end_date, sa.confirmed_at
      from leave_requests l left join sickness_absences sa on sa.leave_request_id = l.id
      where l.end_date >= ${sicknessFrom} and l.start_date <= ${week.weekEnd}
        and ((l.kind = 'holiday' and l.status in ('Approved', 'Pending'))
          or (l.kind = 'sickness' and l.status in ('Recorded', 'Approved')))`),
    rows(sql`select effective_from, weekly_rate, awe_percent, waiting_days, lower_earnings_limit, max_weeks, awe_weeks, created_at from ssp_rates`),
    rows(sql`select band, hourly_rate, effective_from, created_at from minimum_wage_rates`),
    rows(sql`
      select barber_id, week_ending, gross_pay, lines from apprentice_wage_records
      where week_ending < ${week.weekStart} and week_ending >= ${historyFrom}
      order by week_ending desc`),
  ])

  const employedEver = new Set(
    history.filter((h) => h.attr === "employmentType" && h.value === "employed").map((h) => Number(h.barber_id)),
  )

  const out: PersonInput[] = []
  for (const p of people) {
    const id = Number(p.id)
    // Considered: everyone active, plus anyone who has ever been employed.
    if (!p.active && !employedEver.has(id)) continue
    const mine = <T extends Row>(list: T[]) => list.filter((r) => Number(r.barber_id) === id)

    const rotaMins: Record<string, number | null> = {}
    const myPatterns = mine(patterns)
    for (const date of dates) {
      const change = mine(changes).filter((c) => iso(c.date) === date).at(-1)
      if (change) {
        rotaMins[date] = shiftPaid({ start: String(change.start_time ?? ""), end: String(change.end_time ?? "") })
        continue
      }
      const inForce = myPatterns.filter((r) => (iso(r.effective_from) ?? "") <= date).at(-1)
      rotaMins[date] = inForce ? shiftPaid((inForce.days as Shift[])[dayOfWeek(date)]) : null
    }

    const myWages = mine(wages)
    out.push({
      barberId: id,
      name: String(p.name),
      siteName: p.site_name == null ? null : String(p.site_name),
      active: Boolean(p.active),
      isApprentice: Boolean(p.is_apprentice),
      apprenticeStartDate: iso(p.apprentice_start_date),
      dateOfBirth: iso(p.date_of_birth),
      leavingDate: iso(p.leaving_date),
      employment: mine(history)
        .filter((h) => h.attr === "employmentType")
        .map((h) => ({ value: (h.value ?? null) as EmploymentValue, effectiveFrom: iso(h.effective_from)! })),
      payBasis: mine(history)
        .filter((h) => h.attr === "payBasis")
        .map((h) => ({ value: (h.value ?? null) as PayBasisValue, effectiveFrom: iso(h.effective_from)! })),
      payRates: mine(rates).map((r) => ({
        hourlyRate: Number(r.hourly_rate),
        contractedHours: num(r.contracted_hours),
        effectiveFrom: iso(r.effective_from)!,
      })),
      rotaMins,
      holidays: mine(leave)
        .filter((l) => l.kind === "holiday")
        .map((l) => ({ leaveId: Number(l.id), start: iso(l.start_date)!, end: iso(l.end_date)!, status: String(l.status) })),
      sickness: mine(leave)
        .filter((l) => l.kind === "sickness")
        .map((l) => ({ leaveId: Number(l.id), start: iso(l.start_date)!, end: iso(l.end_date)!, confirmed: l.confirmed_at != null })),
      grossNewestFirst: myWages.map((w) => Number(w.gross_pay ?? 0)),
      workedNewestFirst: myWages.map((w) => {
        const lines = (w.lines as { kind?: string; amount?: number | null; paidMins?: number }[] | null) ?? []
        const worked = lines.filter((l) => l.kind === "worked")
        return {
          pay: worked.reduce((s, l) => s + Number(l.amount ?? 0), 0),
          hours: worked.reduce((s, l) => s + Number(l.paidMins ?? 0), 0) / 60,
        }
      }),
    })
  }

  return {
    week,
    people: out,
    sspRules: ssp.map((r) => ({
      effectiveFrom: iso(r.effective_from)!,
      weeklyRate: String(r.weekly_rate),
      awePercent: Number(r.awe_percent),
      waitingDays: Number(r.waiting_days),
      lowerEarningsLimit: r.lower_earnings_limit == null ? null : String(r.lower_earnings_limit),
      maxWeeks: Number(r.max_weeks),
      aweWeeks: Number(r.awe_weeks),
      createdAt: String(r.created_at),
    })),
    minimumRates: minimum.map((r) => ({
      band: String(r.band),
      hourlyRate: String(r.hourly_rate),
      effectiveFrom: iso(r.effective_from)!,
      createdAt: String(r.created_at),
    })),
  }
}
