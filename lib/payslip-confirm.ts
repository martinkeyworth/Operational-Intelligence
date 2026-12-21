import "server-only"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  apprenticePayslips,
  barbers,
  payslipConfirmations,
  payslipPersonSettings,
  sites,
  user as userTable,
} from "@/lib/db/schema"
import { isManagerRole } from "@/lib/access-rules"
import { payslipConfirmSchemaReady, payslipSchemaReady } from "@/lib/payslip-schema"
import {
  HR_FALLBACK_EMAILS,
  confirmStatus,
  matchSiteManagerNames,
  payslipConfirmFindings,
  resolveIndividualConfirmer,
  resolveManagerConfirmer,
  tasksForUser,
  type CandidateUser,
  type ConfirmContext,
  type ConfirmTask,
  type ConfirmerBasis,
  type LiveConfirmation,
  type LiveException,
  type PayslipConfirmFinding,
  type PayslipConfirmStatus,
  type PersonFacts,
} from "@/lib/payslip-confirm-shared"

type Loaded = {
  ctx: ConfirmContext
  people: Map<number, PersonFacts>
  emailByUserId: Map<string, string>
  routeManagerBySlip: Map<number, string>
}

/** Everyone who could be a confirmer, plus every staff record's facts. */
async function loadContext(): Promise<Loaded> {
  const [users, staff, siteRows, settings] = await Promise.all([
    db
      .select({ id: userTable.id, name: userTable.name, email: userTable.email, suspendedAt: userTable.suspendedAt })
      .from(userTable),
    db
      .select({
        id: barbers.id,
        name: barbers.name,
        userId: barbers.userId,
        active: barbers.active,
        role: barbers.role,
        siteId: barbers.siteId,
        managerUserId: barbers.managerUserId,
      })
      .from(barbers)
      .orderBy(barbers.id),
    db.select({ id: sites.id, managerName: sites.managerName }).from(sites),
    db.select({ barberId: payslipPersonSettings.barberId, noManagerRequired: payslipPersonSettings.noManagerRequired }).from(payslipPersonSettings),
  ])

  const staffByUser = new Map<string, typeof staff>()
  for (const s of staff) if (s.userId) staffByUser.set(s.userId, [...(staffByUser.get(s.userId) ?? []), s])

  const candidates = new Map<string, CandidateUser>()
  const emailByUserId = new Map<string, string>()
  for (const u of users) {
    emailByUserId.set(u.id, u.email)
    const records = staffByUser.get(u.id) ?? []
    const onlyInactive = records.length > 0 && records.every((r) => !r.active)
    candidates.set(u.id, {
      id: u.id,
      name: u.name,
      eligible: !u.suspendedAt && !onlyInactive,
      ineligibleReason: u.suspendedAt ? "login suspended" : onlyInactive ? "inactive" : undefined,
    })
  }

  const siteManagersBySite = new Map<number, string[]>()
  for (const site of siteRows) {
    const ids: string[] = []
    for (const s of staff)
      if (s.siteId === site.id && s.active && s.userId && isManagerRole(s.role) && !ids.includes(s.userId)) ids.push(s.userId)
    for (const id of matchSiteManagerNames(site.managerName, users)) if (!ids.includes(id)) ids.push(id)
    siteManagersBySite.set(site.id, ids)
  }

  const idByEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.id]))
  const hrFallbackUserIds = HR_FALLBACK_EMAILS.map((e) => idByEmail.get(e)).filter((x): x is string => Boolean(x))

  const suspended = new Set(users.filter((u) => u.suspendedAt).map((u) => u.id))
  const noManager = new Set(settings.filter((s) => s.noManagerRequired).map((s) => s.barberId))
  const people = new Map<number, PersonFacts>()
  for (const s of staff)
    people.set(s.id, {
      barberId: s.id,
      name: s.name,
      userId: s.userId,
      loginSuspended: s.userId ? suspended.has(s.userId) : false,
      managerUserId: s.managerUserId,
      siteId: s.siteId,
      noManagerRequired: noManager.has(s.id),
    })

  return { ctx: { users: candidates, siteManagersBySite, hrFallbackUserIds }, people, emailByUserId, routeManagerBySlip: await stage10RouteManagers() }
}

/**
 * Stage 10 stores the manager in force at each payslip's period end. When a
 * route exists it wins over today's barbers.manager_user_id, so changing
 * someone's current manager never reroutes their historical payslips.
 */
async function stage10RouteManagers(): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  try {
    const res = await db.execute(sql`
      select payslip_id, manager_user_id from payslip_confirmation_routes
      where to_regclass('public.payslip_confirmation_routes') is not null and manager_user_id is not null
    `)
    const rows = (res as unknown as { rows: { payslip_id: number; manager_user_id: string }[] }).rows ?? []
    for (const r of rows) out.set(Number(r.payslip_id), r.manager_user_id)
  } catch {
    // Table not created yet (pre-migration): fall back to the current manager.
  }
  return out
}

type SlipRef = { id: number; barberId: number }

async function liveConfirmations(payslipIds: number[]): Promise<Map<number, LiveConfirmation[]>> {
  const out = new Map<number, LiveConfirmation[]>()
  if (!payslipIds.length) return out
  const rows = await db
    .select()
    .from(payslipConfirmations)
    .where(and(inArray(payslipConfirmations.payslipId, payslipIds), isNull(payslipConfirmations.withdrawnAt)))
  for (const r of rows) {
    const list = out.get(r.payslipId) ?? []
    list.push({
      side: r.side as LiveConfirmation["side"],
      byUserId: r.confirmedByUserId,
      byName: r.confirmedByName,
      basis: r.confirmerBasis as ConfirmerBasis,
      at: r.confirmedAt.toISOString(),
      note: r.note,
    })
    out.set(r.payslipId, list)
  }
  return out
}

/** HR exceptions per payslip (separate table; never a confirmation). Empty before the migration. */
async function liveExceptions(payslipIds: number[]): Promise<Map<number, LiveException>> {
  const out = new Map<number, LiveException>()
  if (!payslipIds.length) return out
  try {
    const res = await db.execute(sql`
      select id, payslip_id, recorded_by_user_id, recorded_by_name, recorded_at, reason
      from confirmation_exceptions
      where to_regclass('public.confirmation_exceptions') is not null
        and subject_kind = 'payslip' and withdrawn_at is null
        and payslip_id in (${sql.join(payslipIds.map((id) => sql`${id}`), sql`, `)})
    `)
    const rows = (res as unknown as {
      rows: { id: number; payslip_id: number; recorded_by_user_id: string; recorded_by_name: string; recorded_at: string | Date; reason: string }[]
    }).rows ?? []
    for (const r of rows)
      out.set(Number(r.payslip_id), {
        id: Number(r.id),
        recordedByUserId: r.recorded_by_user_id,
        recordedByName: r.recorded_by_name,
        at: new Date(r.recorded_at).toISOString(),
        reason: r.reason,
      })
  } catch {
    // Table not created yet.
  }
  return out
}

function statusesFrom(
  loaded: Loaded,
  slips: SlipRef[],
  live: Map<number, LiveConfirmation[]>,
  exceptions: Map<number, LiveException> = new Map(),
) {
  const out = new Map<number, PayslipConfirmStatus>()
  for (const s of slips) {
    const current = loaded.people.get(s.barberId)
    if (!current) continue
    const routed = loaded.routeManagerBySlip.get(s.id)
    const person = routed ? { ...current, managerUserId: routed } : current
    out.set(
      s.id,
      confirmStatus(
        resolveManagerConfirmer(person, loaded.ctx),
        resolveIndividualConfirmer(person, loaded.ctx),
        live.get(s.id) ?? [],
        exceptions.get(s.id) ?? null,
      ),
    )
  }
  return out
}

/** Confirmation status for the given payslips. Null until the Stage 8 migration is applied. */
export async function getConfirmStatuses(slips: SlipRef[]): Promise<Map<number, PayslipConfirmStatus> | null> {
  if (!(await payslipConfirmSchemaReady())) return null
  const ids = slips.map((s) => s.id)
  const [loaded, live, exceptions] = await Promise.all([loadContext(), liveConfirmations(ids), liveExceptions(ids)])
  return statusesFrom(loaded, slips, live, exceptions)
}

export async function getConfirmStatus(slip: SlipRef): Promise<PayslipConfirmStatus | null> {
  const map = await getConfirmStatuses([slip])
  return map?.get(slip.id) ?? null
}

/** The confirmer's login email (for HR reminders). */
export async function getUserEmail(userId: string): Promise<string | null> {
  const [row] = await db.select({ email: userTable.email }).from(userTable).where(eq(userTable.id, userId))
  return row?.email ?? null
}

type AllSlip = SlipRef & {
  taxYear: string | null
  taxWeek: number | null
  payDate: string | null
  createdAt: Date
}

async function allLiveSlips(): Promise<AllSlip[]> {
  if (!(await payslipSchemaReady())) return []
  const rows = await db
    .select({
      id: apprenticePayslips.id,
      barberId: apprenticePayslips.barberId,
      taxYear: apprenticePayslips.taxYear,
      taxWeek: apprenticePayslips.taxWeek,
      payDate: apprenticePayslips.payDate,
      createdAt: apprenticePayslips.createdAt,
    })
    .from(apprenticePayslips)
    .where(isNull(apprenticePayslips.deletedAt))
  return rows.map((r) => ({ ...r, payDate: r.payDate ? String(r.payDate) : null }))
}

/** Open confirmation tasks for this user (My actions). Computed live, so they clear the moment a side is confirmed. */
export async function getMyPayslipConfirmTasks(userId: string): Promise<ConfirmTask[]> {
  try {
    if (!(await payslipConfirmSchemaReady())) return []
    const slips = await allLiveSlips()
    const [loaded, live, exc] = await Promise.all([loadContext(), liveConfirmations(slips.map((s) => s.id)), liveExceptions(slips.map((s) => s.id))])
    const statuses = statusesFrom(loaded, slips, live, exc)
    return tasksForUser(
      userId,
      slips
        .filter((s) => statuses.has(s.id))
        .map((s) => ({
          id: s.id,
          personName: loaded.people.get(s.barberId)?.name ?? "Unknown",
          taxYear: s.taxYear,
          taxWeek: s.taxWeek,
          payDate: s.payDate,
          status: statuses.get(s.id)!,
          uploadedOn: s.createdAt ? new Date(s.createdAt).toISOString() : null,
        })),
    )
  } catch (e) {
    console.error("[payslip-confirm] tasks failed", e)
    return []
  }
}

/** Compliance findings for every live payslip. Empty until the migration is applied. */
export async function getPayslipConfirmFindings(today: string): Promise<PayslipConfirmFinding[]> {
  if (!(await payslipConfirmSchemaReady())) return []
  const slips = await allLiveSlips()
  const [loaded, live, exc] = await Promise.all([loadContext(), liveConfirmations(slips.map((s) => s.id)), liveExceptions(slips.map((s) => s.id))])
  const statuses = statusesFrom(loaded, slips, live, exc)
  return payslipConfirmFindings(
    slips
      .filter((s) => statuses.has(s.id))
      .map((s) => ({
        id: s.id,
        barberId: s.barberId,
        personName: loaded.people.get(s.barberId)?.name ?? "Unknown",
        taxYear: s.taxYear,
        taxWeek: s.taxWeek,
        payDate: s.payDate,
        uploadedOn: s.createdAt.toISOString().slice(0, 10),
        status: statuses.get(s.id)!,
      })),
    today,
  )
}

/**
 * What a manager-side confirmer may see: enough to check the payment, nothing
 * else — no PDF, tax code, NI, pension, deductions breakdown or notes.
 */
export type ManagerConfirmView = {
  payslipId: number
  barberId: number
  personName: string
  taxYear: string | null
  taxWeek: number | null
  payDate: string | null
  hours: number | null
  grossPay: number
  netPay: number
  payMethod: string | null
  status: PayslipConfirmStatus
}

/** Null unless this user is (or was) the manager-side confirmer for this payslip. */
export async function getManagerConfirmView(userId: string, payslipId: number): Promise<ManagerConfirmView | null> {
  if (!(await payslipConfirmSchemaReady()) || !(await payslipSchemaReady())) return null
  const [row] = await db
    .select({
      id: apprenticePayslips.id,
      barberId: apprenticePayslips.barberId,
      taxYear: apprenticePayslips.taxYear,
      taxWeek: apprenticePayslips.taxWeek,
      payDate: apprenticePayslips.payDate,
      hours: apprenticePayslips.hoursPaid,
      grossPay: apprenticePayslips.grossPay,
      netPay: apprenticePayslips.netPay,
      payMethod: apprenticePayslips.payMethod,
    })
    .from(apprenticePayslips)
    .where(and(eq(apprenticePayslips.id, payslipId), isNull(apprenticePayslips.deletedAt)))
  if (!row) return null
  const [loaded, live, exc] = await Promise.all([loadContext(), liveConfirmations([row.id]), liveExceptions([row.id])])
  const status = statusesFrom(loaded, [row], live, exc).get(row.id)
  if (!status) return null
  const m = status.manager
  const isConfirmer =
    (m.state === "pending" && m.confirmerUserId === userId) || (m.state === "confirmed" && m.byUserId === userId)
  if (!isConfirmer) return null
  return {
    payslipId: row.id,
    barberId: row.barberId,
    personName: loaded.people.get(row.barberId)?.name ?? "Unknown",
    taxYear: row.taxYear,
    taxWeek: row.taxWeek,
    payDate: row.payDate ? String(row.payDate) : null,
    hours: row.hours == null ? null : Number(row.hours),
    grossPay: Number(row.grossPay),
    netPay: Number(row.netPay),
    payMethod: row.payMethod,
    status,
  }
}

/** Distinct manager-side confirmers across payslips (HR filter options). */
export function managerOptions(statuses: Iterable<PayslipConfirmStatus>): { id: string; name: string }[] {
  const seen = new Map<string, string>()
  for (const s of statuses) {
    const m = s.manager
    if (m.state === "pending") seen.set(m.confirmerUserId, m.confirmerName)
    else if (m.state === "confirmed") seen.set(m.byUserId, m.byName)
  }
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
}
