import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { londonToday } from "@/lib/dates-shared"
import { loadPayQueriesForBarber } from "@/lib/pay-query"
import { payQueryFlags } from "@/lib/pay-query-shared"
import { EXPECTED_WORKING_DAYS } from "@/lib/discrepancies-config"
import { loadEmploymentStatuses } from "@/lib/people/employment-type"
import { SEED_DECISIONS } from "@/lib/decisions/seed-shared"
import { BOOKSY_REVIEW_SNAPSHOTS } from "@/lib/rota/booksy-reviews-snapshot-shared"
import {
  NO_BOOKSY_LABEL,
  NO_BOOKSY_REVIEWS_LABEL,
  UTILISATION_BACKGROUND_NOTE,
  snapshotKeyFor,
  utilisationSnapshotPointsFor,
} from "@/lib/one-to-one-inputs-shared"
import {
  HISTORY_WEEKS,
  cadenceMeasure,
  completedWeeks,
  cpdMeasure,
  declarationsMeasure,
  payConfirmMeasure,
  reviewsMeasure,
  rtbMeasure,
  siteConfirmMeasure,
  takingsEntryMeasure,
  utilisationMeasure,
  type CadenceItem,
  type EmploymentBasis,
  type FlagInput,
  type Measure,
} from "@/lib/one-to-one-measures-shared"

type Row = Record<string, unknown>
async function rows(q: ReturnType<typeof sql>): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
const dt = (v: unknown): Date | null => (v == null ? null : v instanceof Date ? v : new Date(String(v)))
const safe = async (q: ReturnType<typeof sql>) => rows(q).catch(() => [] as Row[])

export type OneToOneMeasures = {
  weekEnding: string
  previousOneToOne: string | null
  measures: Measure[]
}

/** Read-only. Every query reads existing records; nothing is written. */
export async function loadOneToOneMeasures(barberId: number, now = new Date()): Promise<OneToOneMeasures> {
  const today = londonToday(now)
  const weeks = completedWeeks(today, HISTORY_WEEKS)
  const start = new Date(Date.parse(`${weeks[0]}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10)

  const [barber] = await rows(
    sql`select b.id, b.is_apprentice, b.expected_working_days, b.user_id, u.name as user_name, u.email as user_email
        from barbers b left join "user" u on u.id = b.user_id where b.id = ${barberId}`,
  )
  const userId = barber?.user_id ? String(barber.user_id) : null
  const userName = barber?.user_name ? String(barber.user_name).trim().toLowerCase() : null
  const userEmail = barber?.user_email ? String(barber.user_email).trim().toLowerCase() : null
  const isApprentice = barber?.is_apprentice === true

  const [employment, prev121, plan, weekly, daily, leave, sites, payConf, wageWeeks, issues, cashDisputes, raid, decEvents] = await Promise.all([
    loadEmploymentStatuses(today, [barberId]).catch(() => new Map()),
    safe(sql`select scheduled_for from one_to_ones where barber_id = ${barberId} and status = 'Completed' and scheduled_for < ${now} order by scheduled_for desc limit 1`),
    safe(sql`select p.target_role, i.status, i.completed_on, i.target_date from learning_plans p left join learning_plan_items i on i.plan_id = p.id where p.barber_id = ${barberId}`),
    safe(sql`select week_ending, cash_rent, card_rent, transfer_completed from weekly_takings where barber_id = ${barberId} and week_ending >= ${start}`),
    safe(sql`select date, created_at from daily_takings where barber_id = ${barberId} and date >= ${start}`),
    safe(sql`select start_date, end_date from leave_requests where barber_id = ${barberId} and status in ('Approved','Recorded') and end_date >= ${start}`),
    userId ? safe(sql`select id, name from sites where ${userId} = any(manager_user_ids)`) : Promise.resolve([] as Row[]),
    safe(sql`select week_ending, side, confirmed_at, withdrawn_at from pay_week_confirmations where barber_id = ${barberId}`),
    safe(sql`select week_ending from apprentice_wage_records where barber_id = ${barberId} and week_ending >= ${start}`),
    safe(sql`select created_at, status, resolved_at from hr_compliance_issues where barber_id = ${barberId}`),
    safe(sql`select disputed_at from apprentice_wage_payments where barber_id = ${barberId} and disputed_at is not null`),
    userName ? safe(sql`select text, due, done, done_at from raid_actions where lower(trim(owner)) = ${userName} and due is not null`) : Promise.resolve([] as Row[]),
    safe(sql`select decision_id, type, at, payload from decision_events`),
  ])

  const siteIds = sites.map((s) => Number(s.id))
  const [siteWeeks, siteConfs] = siteIds.length
    ? await Promise.all([
        safe(sql`select distinct site_id, week_ending from weekly_takings where site_id in (${sql.join(siteIds.map((i) => sql`${i}`), sql`, `)}) and week_ending >= ${start}`),
        safe(sql`select site_id, week_ending, confirmed_at from site_confirmations where confirmed and site_id in (${sql.join(siteIds.map((i) => sql`${i}`), sql`, `)}) and week_ending >= ${start}`),
      ])
    : [[], []]

  const previous121 = prev121[0] ? londonToday(dt(prev121[0].scheduled_for)!) : null

  // Employment basis for RTB / pay confirmation applicability.
  const status = employment.get(barberId)
  const basis: EmploymentBasis = isApprentice ? "apprentice" : status?.kind === "employed" ? "employed" : status?.kind === "self-employed" ? "self-employed" : "unevidenced"

  const items = plan.filter((p) => p.status != null).map((p) => ({ status: String(p.status), completedOn: p.completed_on ? iso(p.completed_on) : null, targetDate: p.target_date ? iso(p.target_date) : null }))
  const planInPlace = plan.length > 0 && (!!plan[0].target_role || items.length > 0)

  const leaveDates: string[] = []
  for (const l of leave) {
    for (let d = iso(l.start_date); d <= iso(l.end_date); d = new Date(Date.parse(`${d}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)) leaveDates.push(d)
  }

  const flags: FlagInput[] = [
    ...issues.map((i) => ({
      raisedOn: londonToday(dt(i.created_at)!),
      open: String(i.status) === "open",
      resolvedOn: i.resolved_at ? londonToday(dt(i.resolved_at)!) : null,
      kind: "compliance" as const,
    })),
    ...cashDisputes.map((c) => ({ raisedOn: londonToday(dt(c.disputed_at)!), open: true, resolvedOn: null, kind: "cash-dispute" as const })),
  ]
  const disputedWeeks = await safe(
    sql`select confirmed_at, withdrawn_at from pay_week_confirmations where barber_id = ${barberId} and outcome = 'disputed'`,
  )
  for (const d of disputedWeeks)
    flags.push({ raisedOn: londonToday(dt(d.confirmed_at)!), open: d.withdrawn_at == null, resolvedOn: d.withdrawn_at ? londonToday(dt(d.withdrawn_at)!) : null, kind: "pay-dispute" })
  flags.push(...payQueryFlags(await loadPayQueriesForBarber(barberId), (at) => londonToday(new Date(at))))

  // Cadence: RAID actions owned by this person's login name + decisions owned by their email.
  const decided = new Map<string, Date>()
  const decideBy = new Map<string, string>()
  for (const e of decEvents) {
    const id = String(e.decision_id)
    const payload = (typeof e.payload === "string" ? JSON.parse(e.payload) : e.payload) as Record<string, unknown> | null
    if (e.type === "decided") decided.set(id, dt(e.at)!)
    if (e.type === "decide-by-set" && typeof payload?.decideBy === "string") decideBy.set(id, payload.decideBy)
  }
  const cadence: CadenceItem[] = [
    ...raid.map((r) => ({ kind: "action" as const, title: String(r.text), due: iso(r.due), doneAt: r.done ? dt(r.done_at) : null })),
    ...(userEmail
      ? SEED_DECISIONS.filter((d) => d.ownerEmails.map((e) => e.toLowerCase()).includes(userEmail))
          .map((d) => ({ d, due: decideBy.get(d.id) ?? d.decideBy }))
          .filter((x): x is { d: (typeof SEED_DECISIONS)[number]; due: string } => !!x.due)
          .map(({ d, due }) => ({ kind: "decision" as const, title: d.title, due, doneAt: decided.get(d.id) ?? null }))
      : []),
  ]

  const reviewRef = snapshotKeyFor(barberId)
  const utilPoints = utilisationSnapshotPointsFor(barberId)

  const confirmation =
    siteIds.length > 0
      ? siteConfirmMeasure(
          {
            sites: sites.map((s) => ({ siteId: Number(s.id), name: String(s.name) })),
            takingWeeks: siteWeeks.map((r) => ({ siteId: Number(r.site_id), weekEnding: iso(r.week_ending) })),
            confirmations: siteConfs.map((r) => ({ siteId: Number(r.site_id), weekEnding: iso(r.week_ending), confirmedAt: dt(r.confirmed_at) })),
          },
          weeks,
          previous121,
        )
      : basis === "apprentice" || basis === "employed"
        ? payConfirmMeasure(
            wageWeeks.map((w) => iso(w.week_ending)),
            payConf.map((p) => ({ weekEnding: iso(p.week_ending), side: String(p.side) as "individual" | "manager", confirmedAt: dt(p.confirmed_at)!, withdrawn: p.withdrawn_at != null })),
            weeks,
            previous121,
          )
        : {
            ...siteConfirmMeasure({ sites: [], takingWeeks: [], confirmations: [] }, weeks, previous121),
            state: "not-applicable" as const,
            period: "Not applicable",
            reason: "Not applicable — not a site manager, and self-employed (no weekly pay confirmation)",
          }

  return {
    weekEnding: weeks.at(-1)!,
    previousOneToOne: previous121,
    measures: [
      cpdMeasure({ planInPlace, items }, weeks, today, previous121),
      utilisationMeasure(utilPoints, NO_BOOKSY_LABEL, UTILISATION_BACKGROUND_NOTE),
      reviewsMeasure(utilPoints.length ? reviewRef : null, BOOKSY_REVIEW_SNAPSHOTS, NO_BOOKSY_REVIEWS_LABEL),
      rtbMeasure(
        basis,
        weekly.map((w) => ({ weekEnding: iso(w.week_ending), due: Number(w.cash_rent) + Number(w.card_rent), paid: w.transfer_completed === true })),
        weeks,
        previous121,
      ),
      confirmation,
      takingsEntryMeasure(
        {
          expectedDays: barber?.expected_working_days == null ? EXPECTED_WORKING_DAYS : Number(barber.expected_working_days),
          days: daily.map((d) => ({ date: iso(d.date), createdAt: dt(d.created_at)! })),
          leaveDates,
        },
        weeks,
        previous121,
        isApprentice,
      ),
      declarationsMeasure(flags, weeks, previous121),
      cadenceMeasure(cadence, weeks, today, previous121),
    ],
  }
}
