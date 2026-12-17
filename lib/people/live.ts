import "server-only"
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { deriveHistory, payslipPeriod, type Gap, type RawData } from "./backfill-shared"
import type { Account, AttrChange, Confirmation, LifecycleEvent, LifecycleState, Payslip, PeopleData, Person } from "./types"

type Row = Record<string, unknown>

async function rows(q: SQL): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}

const iso = (v: unknown): string | null => (v == null ? null : (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10))
const num = (v: unknown): number | null => (v == null ? null : Number(v))
const money = (v: unknown) => Number(v ?? 0)

export const personIdFor = (barberId: number) => `B-${barberId}`

export type LivePeople = {
  data: PeopleData
  /** What HR still has to supply. Derived from the same rules as the backfill; nothing is invented. */
  gaps: (Gap & { personId: string })[]
  /** Session user id → the person id they view as (their own barber record). */
  personForUser: (userId: string) => string
  migrated: boolean
}

export async function stage10Migrated(): Promise<boolean> {
  const [r] = await rows(sql`select to_regclass('public.person_attribute_history') is not null
    and to_regclass('public.person_lifecycle_events') is not null
    and to_regclass('public.payslip_confirmation_routes') is not null as ok`)
  return r?.ok === true
}

export async function loadLivePeople(): Promise<LivePeople> {
  const migrated = await stage10Migrated()
  const [barbers, users, sites, slips, rates, settings, confs, sessions] = await Promise.all([
    rows(sql`select id, name, site_id, role, active, is_apprentice, barber_pct, split_set_at, user_id, manager_user_id,
      start_date::text, apprentice_start_date::text, leaving_date::text, date_of_birth::text, phone, created_at from barbers order by id`),
    rows(sql`select id, name, email, suspended_at from "user"`),
    rows(sql`select id, name from sites order by id`),
    rows(sql`select id, barber_id, pay_date::text, hours_paid, gross_pay, ssp_paid, net_pay, total_deductions, rate, supersedes_id, deleted_at from apprentice_payslips`),
    rows(sql`select barber_id, hourly_rate, contracted_hours, effective_from::text from barber_pay_rates`),
    rows(sql`select barber_id from payslip_person_settings where no_manager_required`),
    rows(sql`select id, payslip_id, side, confirmed_by_user_id, confirmed_at from payslip_confirmations where withdrawn_at is null`),
    rows(sql`select "userId" as user_id, count(*)::int as n from session where "expiresAt" > now() group by "userId"`),
  ])
  const [attrRows, lcRows] = migrated
    ? await Promise.all([
        rows(sql`select id, barber_id, attr, value, effective_from::text, evidence, reason, actor_user_id, created_at from person_attribute_history order by id`),
        rows(sql`select id, barber_id, episode, from_state, state, effective_from::text, evidence, reason, actor_user_id, created_at from person_lifecycle_events order by id`),
      ])
    : [[], []]

  // A user resolves to their own barber record, preferring an active one.
  const userPerson = new Map<string, string>()
  for (const b of [...barbers].sort((x, y) => Number(x.active) - Number(y.active))) {
    if (b.user_id) userPerson.set(String(b.user_id), personIdFor(Number(b.id)))
  }
  const directory: Record<string, string> = {}
  const personForUser = (userId: string) => {
    const p = userPerson.get(userId)
    if (p) return p
    const u = users.find((x) => x.id === userId)
    directory[`U-${userId}`] = String(u?.name ?? "Unknown user")
    return `U-${userId}`
  }

  const emailOf = new Map(users.map((u) => [String(u.id), String(u.email)]))
  const people: Person[] = barbers.map((b) => ({
    id: personIdFor(Number(b.id)),
    name: String(b.name),
    synthetic: false,
    accountId: b.user_id ? String(b.user_id) : null,
    contact: { email: b.user_id ? emailOf.get(String(b.user_id)) ?? null : null, phone: b.phone ? String(b.phone) : null },
    dateOfBirth: iso(b.date_of_birth),
  }))

  const sessionsBy = new Map(sessions.map((s) => [String(s.user_id), Number(s.n)]))
  const accounts: Account[] = users.map((u) => {
    const personIds = barbers.filter((b) => b.user_id === u.id).map((b) => personIdFor(Number(b.id)))
    return {
      id: String(u.id),
      email: String(u.email),
      personIds,
      active: !u.suspended_at,
      suspended: !!u.suspended_at,
      role: "staff",
      sessions: sessionsBy.get(String(u.id)) ?? 0,
      grantedPersonIds: [],
    }
  })

  const changes = attrRows.map((r) => {
    const value = r.attr === "managerId" && typeof r.value === "string" ? personForUser(r.value) : r.value
    return {
      id: `A-${r.id}`,
      personId: personIdFor(Number(r.barber_id)),
      attr: r.attr,
      value,
      effectiveFrom: String(r.effective_from),
      reason: String(r.evidence ?? r.reason),
      changedBy: String(r.actor_user_id),
      changedAt: new Date(String(r.created_at)).toISOString(),
    } as AttrChange
  })

  const lifecycle: LifecycleEvent[] = lcRows.map((r) => ({
    id: `L-${r.id}`,
    personId: personIdFor(Number(r.barber_id)),
    episode: Number(r.episode),
    from: (r.from_state as LifecycleState | null) ?? null,
    to: r.state as LifecycleState,
    effectiveDate: String(r.effective_from),
    reason: String(r.evidence ?? r.reason),
    actorId: String(r.actor_user_id),
    at: new Date(String(r.created_at)).toISOString(),
  }))

  const superseded = new Set(slips.filter((p) => p.supersedes_id != null).map((p) => Number(p.supersedes_id)))
  const payslips: Payslip[] = slips
    .filter((p) => !p.deleted_at && !superseded.has(Number(p.id)) && p.pay_date)
    .map((p) => {
      const { start, end } = payslipPeriod(String(p.pay_date))
      return {
        id: String(p.id),
        personId: personIdFor(Number(p.barber_id)),
        periodStart: start,
        periodEnd: end,
        payDate: String(p.pay_date),
        instructionId: null,
        hours: money(p.hours_paid),
        gross: money(p.gross_pay),
        ssp: money(p.ssp_paid),
        holidayPay: 0,
        deductions: money(p.total_deductions),
        net: money(p.net_pay),
      }
    })
  const confirmations: Confirmation[] = confs.map((c) => ({
    id: String(c.id),
    payslipId: String(c.payslip_id),
    side: c.side as Confirmation["side"],
    confirmerId: personForUser(String(c.confirmed_by_user_id)),
    on: iso(c.confirmed_at)!,
  }))

  const raw: RawData = {
    barbers: barbers.map((x) => ({
      id: Number(x.id), name: String(x.name), siteId: num(x.site_id), role: (x.role as string) ?? null, active: !!x.active,
      isApprentice: !!x.is_apprentice, barberPct: num(x.barber_pct), splitSetAt: iso(x.split_set_at),
      userId: (x.user_id as string) ?? null, managerUserId: (x.manager_user_id as string) ?? null,
      startDate: (x.start_date as string) ?? null, apprenticeStartDate: (x.apprentice_start_date as string) ?? null,
      leavingDate: (x.leaving_date as string) ?? null, createdAt: iso(x.created_at)!,
    })),
    users: users.map((u) => ({ id: String(u.id), suspendedAt: iso(u.suspended_at) })),
    payslips: slips.map((p) => ({ id: Number(p.id), barberId: Number(p.barber_id), payDate: String(p.pay_date), rate: num(p.rate), supersedesId: num(p.supersedes_id), deletedAt: p.deleted_at ? String(p.deleted_at) : null })),
    payRates: rates.map((r) => ({ barberId: Number(r.barber_id), hourlyRate: Number(r.hourly_rate), contractedHours: num(r.contracted_hours), effectiveFrom: String(r.effective_from) })),
    noManagerRequired: settings.map((s) => Number(s.barber_id)),
  }
  const gaps = deriveHistory(raw).gaps.map((g) => ({ ...g, personId: personIdFor(g.barberId) }))

  return {
    data: {
      sites: sites.map((s) => ({ id: Number(s.id), name: String(s.name) })),
      people,
      accounts,
      lifecycle,
      changes,
      onboarding: [],
      rtw: [],
      overrides: [],
      rota: [],
      absences: [],
      payslips,
      confirmations,
      rules: [],
      instructions: [],
      referrals: [],
      ledger: [],
      directory,
    },
    gaps,
    personForUser,
    migrated,
  }
}
