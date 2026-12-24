import "server-only"
import { pool } from "@/lib/db"
import {
  nmwWeekFor,
  dedupePayWeeks,
  payslipToPersonWeek,
  summarise,
  wageWeekToPersonWeek,
  type PersonSummary,
  type PersonWeek,
  type RawPerson,
  type WeekConfirmation,
} from "@/lib/nmw/compute-shared"
import {
  APPRENTICE_AUDIT_ACTION,
  PAYSLIP_EVIDENCE,
  STATED_PERIODS,
  checkPayslipEvidence,
  apprenticePopulation,
  completenessNote,
  auditDetailShowsApprentice,
  evidenceInWindow,
  isHistoricalOnly,
  resolveStatedBarbers,
  periodGapsInWindow,
  periodLabel,
  sixYearWindowStart,
  windowScope,
  windowScopeLabel,
  type WindowScope,
  type ApprenticeRecord,
  type EmploymentPeriod,
  type PayslipEvidenceCheck,
  type PayslipEvidencePoint,
} from "@/lib/nmw/history-shared"

const d = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)
const n = (v: unknown): number | null => (v == null ? null : Number(v))

export type NmwPersonReport = {
  barberId: number | null
  name: string
  siteName: string | null
  active: boolean
  dateOfBirth: string | null
  apprenticeStartDate: string | null
  isApprentice: boolean
  apprenticeEvidence: ApprenticeRecord["evidence"]
  weeks: PersonWeek[]
  summary: PersonSummary
  periods: { period: EmploymentPeriod; label: string; gaps: string[]; inWindow: boolean; scope: WindowScope; scopeLabel: string | null }[]
  /** Historical payslips supplied outside the app, each checked against its statutory table. */
  evidencePoints: { point: PayslipEvidencePoint; check: PayslipEvidenceCheck; inWindow: boolean }[]
  /** Every stated period ended before the window and there are no in-window pay records. */
  historicalOnly: boolean
}

const evidenceFor = (periodKeys: string[], windowStart: string) =>
  PAYSLIP_EVIDENCE.filter((e) => periodKeys.includes(e.periodKey)).map((point) => ({
    point,
    check: checkPayslipEvidence(point),
    inWindow: evidenceInWindow(point, windowStart),
  }))

type PeriodEvidenceInput = { dateOfBirth: string | null; apprenticeStartDate: string | null; payslips: number; wageWeeks: number }

function periodRow(p: EmploymentPeriod, e: PeriodEvidenceInput, windowStart: string) {
  const scope = windowScope(p, windowStart)
  return {
    period: p,
    label: periodLabel(p),
    gaps: periodGapsInWindow(p, { ...e, evidenceWeeks: evidenceCount(p.key) }, windowStart),
    inWindow: scope !== "outside",
    scope,
    scopeLabel: windowScopeLabel(scope, windowStart),
  }
}


const evidenceCount = (periodKey: string) => PAYSLIP_EVIDENCE.filter((e) => e.periodKey === periodKey).length

export type NmwReport = {
  generatedOn: string
  windowStart: string
  /** Set while the HR apprentice/employed list action is still open. */
  completenessNote: string | null
  people: NmwPersonReport[]
  totals: { people: number; weeks: number; below: number; zeroHeadroom: number; insufficient: number; shortfall: number }
}

/**
 * Read-only: every person who is or was an apprentice (evidence-based), plus
 * anyone with wage records or payslips, with each week checked against NMW.
 */
export async function loadNmwReport(today: string): Promise<NmwReport> {
  const windowStart = sixYearWindowStart(today)
  const client = await pool.connect()
  try {
    await client.query("begin read only")
    const barbers = (
      await client.query(
        `select b.id, b.name, b.active, b.is_apprentice, b.date_of_birth, b.apprentice_start_date, b.leaving_date, b.role, s.name as site_name
           from barbers b left join sites s on s.id = b.site_id`,
      )
    ).rows
    const audit = (
      await client.query(
        `select entity_id, detail from hr_audit_log
          where entity in ('person','barber') and detail::text ilike '%apprentic%'`,
      )
    ).rows
    const auditIds = new Set(audit.filter((r) => auditDetailShowsApprentice(r.detail)).map((r) => Number(r.entity_id)))

    const wages = (
      await client.query(
        `select w.barber_id, w.week_ending, w.lines, w.gross_pay, w.payroll_locked_at, h.status
           from apprentice_wage_records w
           left join apprentice_weekly_hours h on h.id = w.hours_id
          where w.week_ending >= $1
          order by w.week_ending`,
        [windowStart],
      )
    ).rows
    const payslips = (
      await client.query(
        `select s.* from apprentice_payslips s
          where s.deleted_at is null and s.pay_date >= $1
            and not exists (select 1 from apprentice_payslips q where q.supersedes_id = s.id and q.deleted_at is null)
          order by s.pay_date`,
        [windowStart],
      )
    ).rows
    const confs = (
      await client.query(
        `select barber_id, week_ending, side, confirmed_by_name, confirmed_at, outcome
           from pay_week_confirmations where withdrawn_at is null`,
      )
    ).rows
    const exceptions = (
      await client.query(
        `select barber_id, payslip_id, week_ending, reason from confirmation_exceptions where withdrawn_at is null`,
      )
    ).rows
    const listAction = (
      await client.query(`select id, status from actions where title = any($1) order by id limit 1`, [
        [APPRENTICE_AUDIT_ACTION.title, APPRENTICE_AUDIT_ACTION.previousTitle],
      ])
    ).rows[0] as { id: number; status: string } | undefined
    await client.query("rollback")

    const stated = resolveStatedBarbers(STATED_PERIODS, barbers)
    const population = apprenticePopulation(
      barbers.map((b) => ({
        id: b.id,
        name: b.name,
        isApprentice: !!b.is_apprentice,
        apprenticeStartDate: d(b.apprentice_start_date),
        auditShowsApprentice: auditIds.has(b.id),
      })),
      stated,
    )
    const popById = new Map(population.filter((p) => p.barberId != null).map((p) => [p.barberId!, p]))
    const withPay = new Set<number>([...wages.map((w) => w.barber_id), ...payslips.map((s) => s.barber_id)])

    const people: NmwPersonReport[] = []
    for (const b of barbers) {
      const pop = popById.get(b.id)
      if (!pop && !withPay.has(b.id)) continue
      const person: RawPerson = {
        barberId: b.id,
        name: b.name,
        active: !!b.active,
        suspended: false,
        role: b.role ?? null,
        siteName: b.site_name ?? null,
        leavingDate: d(b.leaving_date),
        employmentType: null,
        employmentEvidenced: false,
        dateOfBirth: d(b.date_of_birth),
        isApprentice: !!b.is_apprentice,
        apprenticeStartDate: d(b.apprentice_start_date),
      }
      const myWages = wages.filter((w) => w.barber_id === b.id)
      const firstDay =
        myWages.length > 0
          ? ((myWages[0].lines as { date: string }[]) ?? []).map((l) => l.date).sort()[0] ?? null
          : null
      const weeks: PersonWeek[] = []
      for (const w of myWages) {
        const we = d(w.week_ending)!
        const wc: WeekConfirmation[] = confs
          .filter((c) => c.barber_id === b.id && d(c.week_ending) === we)
          .map((c) => ({ side: c.side, byName: c.confirmed_by_name, at: new Date(c.confirmed_at).toISOString(), outcome: c.outcome ?? null }))
        const ex = exceptions.find((e) => e.barber_id === b.id && d(e.week_ending) === we)
        weeks.push(
          wageWeekToPersonWeek(person, { weekEnding: we, lines: w.lines ?? [], grossPay: n(w.gross_pay), hoursStatus: w.status ?? null, payrollLocked: w.payroll_locked_at != null }, firstDay, wc, ex?.reason ?? null),
        )
      }
      for (const s of payslips.filter((p) => p.barber_id === b.id)) {
        const ex = exceptions.find((e) => e.payslip_id === s.id)
        weeks.push(
          payslipToPersonWeek(
            person,
            {
              id: s.id,
              payDate: d(s.pay_date)!,
              periodStart: d(s.period_start),
              periodEnd: d(s.period_end),
              taxYear: s.tax_year ?? null,
              taxWeek: s.tax_week ?? null,
              basicHours: n(s.basic_hours),
              hoursPaid: n(s.hours_paid),
              grossPay: n(s.gross_pay),
              sspPaid: n(s.ssp_paid),
              tax: n(s.tax),
              employeeNi: n(s.employee_ni),
              pension: n(s.pension),
              totalDeductions: n(s.total_deductions),
              netPay: n(s.net_pay),
              rate: n(s.rate),
            },
            ex?.reason ?? null,
          ),
        )
      }
      const deduped = dedupePayWeeks(weeks)
      weeks.length = 0
      weeks.push(...deduped)
      weeks.sort((a, z) => (a.periodEnd ?? a.payDate ?? "").localeCompare(z.periodEnd ?? z.payDate ?? ""))
      const evidence = { dateOfBirth: person.dateOfBirth, apprenticeStartDate: person.apprenticeStartDate, payslips: weeks.filter((w) => w.source === "payslip").length, wageWeeks: weeks.filter((w) => w.source === "wage-record").length }
      const mine = stated.filter((p) => p.barberId === b.id)
      const periods = mine.map((p) => periodRow(p, evidence, windowStart))
      people.push({
        barberId: b.id,
        name: b.name,
        siteName: person.siteName,
        active: person.active,
        dateOfBirth: person.dateOfBirth,
        apprenticeStartDate: person.apprenticeStartDate,
        isApprentice: person.isApprentice,
        apprenticeEvidence: pop?.evidence ?? [],
        weeks,
        summary: summarise(weeks),
        periods,
        evidencePoints: evidenceFor(mine.map((p) => p.key), windowStart),
        historicalOnly: isHistoricalOnly({ periods, weeks }),
      })
    }
    // People stated by Martin who have no record in the app at all. Periods ending
    // before the six-year window are kept on the list as historical records only.
    for (const p of stated.filter((x) => x.barberId == null)) {
      const evidence = { dateOfBirth: null, apprenticeStartDate: null, payslips: 0, wageWeeks: 0 }
      const pop = population.find((r) => r.key === `stated:${p.key}`)
      people.push({
        barberId: null,
        name: p.personName,
        siteName: null,
        active: false,
        dateOfBirth: null,
        apprenticeStartDate: null,
        isApprentice: p.kind === "apprentice",
        apprenticeEvidence: pop?.evidence ?? [],
        weeks: [],
        summary: summarise([]),
        periods: [periodRow(p, evidence, windowStart)],
        evidencePoints: evidenceFor([p.key], windowStart),
        historicalOnly: windowScope(p, windowStart) === "outside",
      })
    }
    people.sort((a, z) => z.summary.below - a.summary.below || a.name.localeCompare(z.name))

    const totals = people.filter((p) => !p.historicalOnly).reduce(
      (t, p) => ({
        people: t.people + 1,
        weeks: t.weeks + p.summary.weeks,
        below: t.below + p.summary.below,
        zeroHeadroom: t.zeroHeadroom + p.summary.zeroHeadroom,
        insufficient: t.insufficient + p.summary.insufficient,
        shortfall: Math.round((t.shortfall + p.summary.shortfall) * 100) / 100,
      }),
      { people: 0, weeks: 0, below: 0, zeroHeadroom: 0, insufficient: 0, shortfall: 0 },
    )
    return { generatedOn: today, windowStart, completenessNote: completenessNote(listAction ?? null), people, totals }
  } catch (e) {
    await client.query("rollback").catch(() => {})
    throw e
  } finally {
    client.release()
  }
}

export type NmwPayWeek = {
  person: Pick<NmwPersonReport, "name" | "dateOfBirth" | "isApprentice" | "apprenticeStartDate"> | null
  week: PersonWeek | null
}

/** Read-only NMW check for one person's pay week, using the same calculation as the HMRC extract. */
export async function loadNmwPayWeek(barberId: number, weekEnding: string, today: string): Promise<NmwPayWeek> {
  const report = await loadNmwReport(today)
  const p = report.people.find((x) => x.barberId === barberId)
  if (!p) return { person: null, week: null }
  return {
    person: { name: p.name, dateOfBirth: p.dateOfBirth, isApprentice: p.isApprentice, apprenticeStartDate: p.apprenticeStartDate },
    week: nmwWeekFor(p.weeks, weekEnding),
  }
}
