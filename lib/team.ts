import "server-only"
import { db } from "@/lib/db"
import {
  barbers,
  sites,
  weeklyTakings,
  leaveRequests,
  oneToOnes,
  threeSixtyCycles,
  threeSixtyNominees,
  user as userTable,
} from "@/lib/db/schema"
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm"
import type { Rag } from "@/lib/format"
import { LEADERSHIP_HOLIDAY_EMAILS, isLeadershipHolidayEmail } from "@/lib/access-types"
import { normalizeSiteName } from "@/lib/brands"
import { RTB_PER_BARBER } from "@/lib/capacity-config"
import { getCurrentOperatingWeek } from "@/lib/data"
import { currentPeriod } from "@/lib/learning-types"
import { excludeOwnRequests, type MyRequestRow } from "@/lib/my-holidays-shared"

/** A person's own holiday requests from the start of last year onwards, all
 *  statuses (pending, approved, declined, cancelled), for /my-holidays. */
export async function getMyHolidayRequests(barberId: number): Promise<MyRequestRow[]> {
  const from = `${new Date().getFullYear() - 1}-01-01`
  const rows = await db
    .select({
      id: leaveRequests.id,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      days: leaveRequests.days,
      status: leaveRequests.status,
      reason: leaveRequests.reason,
    })
    .from(leaveRequests)
    .where(and(eq(leaveRequests.barberId, barberId), eq(leaveRequests.kind, "holiday"), gte(leaveRequests.startDate, from)))
    .orderBy(asc(leaveRequests.startDate))
  return rows.map((r) => ({ ...r, startDate: String(r.startDate), endDate: String(r.endDate) }))
}

/** The person's OWN sickness records (this year and last) for /my-sickness. */
export async function getMySicknessRecords(barberId: number) {
  const from = `${new Date().getFullYear() - 1}-01-01`
  const rows = await db
    .select({
      id: leaveRequests.id,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      days: leaveRequests.days,
      status: leaveRequests.status,
      reason: leaveRequests.reason,
    })
    .from(leaveRequests)
    .where(and(eq(leaveRequests.barberId, barberId), eq(leaveRequests.kind, "sickness"), gte(leaveRequests.startDate, from)))
    .orderBy(asc(leaveRequests.startDate))
  return rows.map((r) => ({ ...r, startDate: String(r.startDate), endDate: String(r.endDate) }))
}

// ---------------------------------------------------------------------------
// TEAM AREA  —  self-service HR + performance hub for barbers & apprentices.
// ---------------------------------------------------------------------------

/** Weekly RTB target every barber is measured against (£). */
export const RTB_TARGET = RTB_PER_BARBER

// --- RAG rules -------------------------------------------------------------

/** Sickness: 0-4 days green, 5 amber, 6+ red (rolling leave year). */
export function ragForSickness(days: number): Rag {
  if (days >= 6) return "red"
  if (days >= 5) return "amber"
  return "green"
}

/** Days of notice between a request's creation and its start date (min 0). */
function noticeDaysBetween(createdAt: Date | string, startDate: string): number {
  const created = new Date(createdAt)
  created.setHours(0, 0, 0, 0)
  const start = new Date(startDate + "T00:00:00")
  const diff = Math.round((start.getTime() - created.getTime()) / (1000 * 60 * 60 * 24))
  return Math.max(0, diff)
}

/** Policy: holiday needs at least one month's (30 days') notice. */
export const HOLIDAY_NOTICE_DAYS = 30

export type PendingApproval = {
  id: number
  barberId: number
  barberName: string
  startDate: string
  endDate: string
  days: number
  reason: string | null
  createdAt: Date
  noticeDays: number
  /** True when notice is under one month (an exception to the policy). */
  isException: boolean
}

/**
 * Pending holiday requests this user is responsible for approving. A manager
 * sees only their own direct reports (barbers whose `managerUserId` is them);
 * a team admin (company + dashboard) sees every pending request. This is what
 * lets a non-dashboard branch manager approve their staff's holiday.
 */
export async function getPendingHolidayApprovals(
  userId: string,
  seeAll = false,
): Promise<PendingApproval[]> {
  const rows = await db
    .select({
      id: leaveRequests.id,
      barberId: leaveRequests.barberId,
      barberName: barbers.name,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      days: leaveRequests.days,
      reason: leaveRequests.reason,
      createdAt: leaveRequests.createdAt,
      managerUserId: barbers.managerUserId,
      requesterUserId: barbers.userId,
    })
    .from(leaveRequests)
    .innerJoin(barbers, eq(barbers.id, leaveRequests.barberId))
    .where(and(eq(leaveRequests.kind, "holiday"), eq(leaveRequests.status, "Pending")))
    .orderBy(asc(leaveRequests.startDate))

  // The viewer's own requests live in /my-holidays, never in the queue they manage.
  const others = excludeOwnRequests(rows, userId)
  const mine = seeAll ? others : others.filter((r) => r.managerUserId === userId)
  return mine.map((r) => {
    const noticeDays = noticeDaysBetween(r.createdAt, r.startDate)
    return {
      id: r.id,
      barberId: r.barberId,
      barberName: r.barberName,
      startDate: r.startDate,
      endDate: r.endDate,
      days: r.days,
      reason: r.reason,
      createdAt: r.createdAt,
      noticeDays,
      isException: noticeDays < HOLIDAY_NOTICE_DAYS,
    }
  })
}

export type ApprovedHoliday = {
  id: number
  barberId: number
  barberName: string
  startDate: string
  endDate: string
  days: number
}

/**
 * Upcoming APPROVED holiday this user is responsible for (endDate today or
 * later), scoped exactly like getPendingHolidayApprovals: a manager sees their
 * direct reports; a team admin sees everyone. Lets leadership cancel or change
 * an already-approved booking from the approvals hub, not just the member page.
 */
export async function getUpcomingApprovedHolidays(
  userId: string,
  seeAll = false,
): Promise<ApprovedHoliday[]> {
  const today = new Date().toISOString().slice(0, 10)
  const rows = await db
    .select({
      id: leaveRequests.id,
      barberId: leaveRequests.barberId,
      barberName: barbers.name,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      days: leaveRequests.days,
      managerUserId: barbers.managerUserId,
    })
    .from(leaveRequests)
    .innerJoin(barbers, eq(barbers.id, leaveRequests.barberId))
    .where(
      and(
        eq(leaveRequests.kind, "holiday"),
        eq(leaveRequests.status, "Approved"),
        gte(leaveRequests.endDate, today),
      ),
    )
    .orderBy(asc(leaveRequests.startDate))

  const mine = seeAll ? rows : rows.filter((r) => r.managerUserId === userId)
  return mine.map((r) => ({
    id: r.id,
    barberId: r.barberId,
    barberName: r.barberName,
    startDate: r.startDate,
    endDate: r.endDate,
    days: r.days,
  }))
}

// --- Holiday capacity (concurrent time-off cap per site) -------------------

/** How many barbers may be on approved holiday at the SAME time at this site.
 *  Soresby = 2, everyone else = 1. Reads the site's holidayCap (default 1). */
export async function getSiteHolidayCap(siteId: number): Promise<number> {
  const [row] = await db
    .select({ cap: sites.holidayCap })
    .from(sites)
    .where(eq(sites.id, siteId))
  return row?.cap ?? 1
}

/**
 * Would a new holiday request for [start,end] break the site's concurrent
 * time-off cap on ANY overlapping day? Only APPROVED holiday for OTHER barbers
 * at the site counts toward the cap — pending requests don't hold a slot.
 * Returns the cap and the peak number of people already off on the busiest
 * overlapping day; `overCapacity` is true when those slots are already full.
 */
export async function getHolidayCapacityConflict({
  siteId,
  excludeBarberId,
  start,
  end,
}: {
  siteId: number
  excludeBarberId: number
  start: string
  end: string
}): Promise<{ overCapacity: boolean; cap: number; peakConcurrent: number }> {
  const cap = await getSiteHolidayCap(siteId)

  // Approved holiday for OTHER barbers at this site that overlaps the range.
  const rows = await db
    .select({
      barberId: leaveRequests.barberId,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
    })
    .from(leaveRequests)
    .innerJoin(barbers, eq(leaveRequests.barberId, barbers.id))
    .where(
      and(
        eq(barbers.siteId, siteId),
        ne(leaveRequests.barberId, excludeBarberId),
        eq(leaveRequests.kind, "holiday"),
        eq(leaveRequests.status, "Approved"),
        lte(leaveRequests.startDate, end),
        gte(leaveRequests.endDate, start),
      ),
    )

  // Per-day concurrency across the requested range: the busiest day wins.
  // Iterate in UTC so the ISO day label never drifts with the server timezone.
  let peakConcurrent = 0
  const from = new Date(start + "T00:00:00Z")
  const to = new Date(end + "T00:00:00Z")
  for (let d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10)
    const offThatDay = new Set(
      rows
        .filter((r) => String(r.startDate) <= iso && String(r.endDate) >= iso)
        .map((r) => r.barberId),
    )
    if (offThatDay.size > peakConcurrent) peakConcurrent = offThatDay.size
  }

  // Adding this barber would make it peakConcurrent + 1; that breaches the cap
  // when the cap's slots are already taken on some overlapping day.
  return { overCapacity: peakConcurrent >= cap, cap, peakConcurrent }
}

/**
 * Senior-leadership concurrent time-off rule: at most ONE of the leadership
 * trio (Martin/Cosmin/Mario, identified by their linked login email) may be on
 * approved holiday at a time, ACROSS ALL SITES. Returns whether any OTHER trio
 * member already has approved holiday overlapping [start,end], plus that
 * person's name for the message. Only APPROVED holiday counts (pending doesn't
 * hold a slot). `excludeBarberId` is the requester, so their own bookings never
 * block themselves.
 */
export async function getLeadershipHolidayConflict({
  excludeBarberId,
  start,
  end,
}: {
  excludeBarberId: number
  start: string
  end: string
}): Promise<{ conflict: boolean; withName: string | null }> {
  const rows = await db
    .select({
      barberId: leaveRequests.barberId,
      barberName: barbers.name,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      email: userTable.email,
    })
    .from(leaveRequests)
    .innerJoin(barbers, eq(leaveRequests.barberId, barbers.id))
    .innerJoin(userTable, eq(barbers.userId, userTable.id))
    .where(
      and(
        ne(leaveRequests.barberId, excludeBarberId),
        eq(leaveRequests.kind, "holiday"),
        eq(leaveRequests.status, "Approved"),
        lte(leaveRequests.startDate, end),
        gte(leaveRequests.endDate, start),
        inArray(userTable.email, LEADERSHIP_HOLIDAY_EMAILS),
      ),
    )
    .orderBy(asc(leaveRequests.startDate))

  const hit = rows[0]
  return { conflict: Boolean(hit), withName: hit?.barberName ?? null }
}

export type HolidayInRange = {
  barberId: number
  barberName: string
  siteName: string
  start: string
  end: string
  days: number
}

/**
 * Every APPROVED holiday booking that overlaps [start, end], across ALL sites,
 * ordered by start date. Powers the "who's off" lookahead emails (the monthly
 * last-Saturday digest for the coming month, and the rest-of-year schedule for
 * leadership). Pending/declined requests are excluded — approved = confirmed.
 */
export async function getApprovedHolidaysInRange(
  start: string,
  end: string,
): Promise<HolidayInRange[]> {
  const rows = await db
    .select({
      barberId: leaveRequests.barberId,
      barberName: barbers.name,
      siteName: sites.name,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      days: leaveRequests.days,
    })
    .from(leaveRequests)
    .innerJoin(barbers, eq(leaveRequests.barberId, barbers.id))
    .leftJoin(sites, eq(barbers.siteId, sites.id))
    .where(
      and(
        eq(leaveRequests.kind, "holiday"),
        eq(leaveRequests.status, "Approved"),
        lte(leaveRequests.startDate, end),
        gte(leaveRequests.endDate, start),
      ),
    )
    .orderBy(leaveRequests.startDate)

  return rows.map((r) => ({
    barberId: r.barberId,
    barberName: r.barberName,
    siteName: normalizeSiteName(r.siteName) ?? "—",
    start: String(r.startDate),
    end: String(r.endDate),
    days: r.days,
  }))
}

export type ManagerWithReports = {
  userId: string
  name: string
  email: string
  barberIds: number[]
}

/**
 * Every login that manages at least one ACTIVE barber, with the ids of their
 * direct reports. Used by the monthly holiday digest to send each manager just
 * their own team's bookings (leadership still get the whole company). A barber
 * whose manager_user_id is null is simply not attributed to anyone here.
 */
export async function getManagersWithReports(): Promise<ManagerWithReports[]> {
  const rows = await db
    .select({
      userId: userTable.id,
      name: userTable.name,
      email: userTable.email,
      barberId: barbers.id,
    })
    .from(barbers)
    .innerJoin(userTable, eq(barbers.managerUserId, userTable.id))
    .where(eq(barbers.active, true))

  const byManager = new Map<string, ManagerWithReports>()
  for (const r of rows) {
    const existing = byManager.get(r.userId)
    if (existing) {
      existing.barberIds.push(r.barberId)
    } else {
      byManager.set(r.userId, {
        userId: r.userId,
        name: r.name,
        email: r.email,
        barberIds: [r.barberId],
      })
    }
  }
  return Array.from(byManager.values())
}

export type ManagerOneToOneReview = {
  barber: { id: number; name: string }
  scheduled: { id: number; scheduledFor: string } | null
  history: { id: number; scheduledFor: string; completedAt: string | null; notes: string | null }[]
}

/**
 * GDPR-scoped 1-2-1 view for a barber's assigned MANAGER (or a team admin).
 * Returns ONLY that one barber's 1-2-1 schedule + completed notes — no takings,
 * holiday, sickness, 360 or any other personal data. Returns null when the
 * viewer is neither the barber's assigned manager nor a team admin, so a
 * manager can only ever open a direct report — never their own record (their
 * row points to THEIR manager, not themselves) and never a peer's.
 */
export async function getOneToOneReviewForManager(
  barberId: number,
  viewer: { id: string; isTeamAdmin: boolean },
): Promise<ManagerOneToOneReview | null> {
  const [barber] = await db
    .select({ id: barbers.id, name: barbers.name, managerUserId: barbers.managerUserId })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  if (!barber) return null

  const isManager = barber.managerUserId != null && barber.managerUserId === viewer.id
  if (!isManager && !viewer.isTeamAdmin) return null

  const rows = await db
    .select({
      id: oneToOnes.id,
      scheduledFor: oneToOnes.scheduledFor,
      status: oneToOnes.status,
      completedAt: oneToOnes.completedAt,
      notes: oneToOnes.notes,
    })
    .from(oneToOnes)
    .where(eq(oneToOnes.barberId, barberId))
    .orderBy(desc(oneToOnes.scheduledFor))

  // The current open 1-2-1 to complete = the most recent still-Scheduled one.
  const scheduledRow = rows.find((r) => r.status === "Scheduled") ?? null
  const history = rows
    .filter((r) => r.status === "Completed")
    .map((r) => ({
      id: r.id,
      scheduledFor: r.scheduledFor.toISOString(),
      completedAt: r.completedAt ? r.completedAt.toISOString() : null,
      notes: r.notes,
    }))

  return {
    barber: { id: barber.id, name: barber.name },
    scheduled: scheduledRow
      ? { id: scheduledRow.id, scheduledFor: scheduledRow.scheduledFor.toISOString() }
      : null,
    history,
  }
}

/** Holiday: counts DOWN from the 28-day allowance. Plenty left = green,
 *  running low = amber, none left (or over) = red. */
export function ragForHoliday(remaining: number, allowance: number): Rag {
  if (remaining <= 0) return "red"
  if (allowance > 0 && remaining <= allowance * 0.15) return "amber"
  return "green"
}

/** A single takings figure vs the £500 weekly RTB target. RTB is a hard
 *  target (matching ragForRtb): green only at/above £500, red below. */
export function ragForWeekTakings(total: number): Rag {
  return total >= RTB_TARGET ? "green" : "red"
}

// --- Leave-year helper -----------------------------------------------------

export function currentLeaveYear(now = new Date()): number {
  return now.getFullYear()
}

/**
 * The leave year a booking belongs to, derived from the date it STARTS rather
 * than the date it was booked. Writes must use this: tagging by booking date
 * meant a holiday booked in 2026 for Sep 2027 consumed the 2026 allowance,
 * pushing the balance negative ("-6 / 28 days left"). Reads still use
 * currentLeaveYear() to show the balance for the year we're in now.
 */
export function leaveYearForDate(startISO: string, fallback = new Date()): number {
  const d = new Date(startISO + "T00:00:00")
  return Number.isNaN(d.getTime()) ? fallback.getFullYear() : d.getFullYear()
}

// --- Barber <-> login linking ----------------------------------------------

/** Resolve the operational barber record for a logged-in user, if linked. */
export async function getBarberForUser(userId: string) {
  const [row] = await db.select().from(barbers).where(eq(barbers.userId, userId))
  return row ?? null
}

/** Link / unlink a barber record to a login account (admin action). */
export async function linkBarberToUser(barberId: number, userId: string | null) {
  await db.update(barbers).set({ userId }).where(eq(barbers.id, barberId))
}

/**
 * Resolve the barber record for a logged-in user, self-healing a broken link.
 * This backs the personal Team Area (holiday self-service):
 *   1. return the record already linked by this login id; else
 *   2. claim a roster record whose name matches the login (full name, then
 *      first name) AND whose link is "free" — either unlinked (userId IS NULL)
 *      or ORPHANED (userId points at a login that no longer exists, e.g. the
 *      person re-registered and got a new id). Active rows are preferred over
 *      inactive. The chosen row is permanently re-linked to the current id, so
 *      it self-heals on first access; else
 *   3. for the known leadership trio (Martin/Cosmin/Mario) ONLY, self-provision
 *      a record — they must always reach their bookings and the leadership
 *      holiday rule already assumes they have a linked barber row.
 * Returns null for everyone else with no barber presence (an admin must link
 * them in Admin → Team), so ordinary company logins can never spawn a
 * duplicate "barber" record.
 *
 * Why this exists: gating Team Area on the `isBarber` capability alone hid it
 * from leadership (e.g. the CEO, who books holidays but isn't a takings
 * "barber"), and a strict userId-only lookup left anyone whose roster row was
 * never linked — or was linked to a stale login — unable to reach their own
 * bookings.
 */
export async function resolveBarberForUser(u: {
  id: string
  name?: string | null
  email?: string | null
}) {
  // 1. Already linked by login id.
  const existing = await getBarberForUser(u.id)
  if (existing) return existing

  const displayName = (u.name?.trim() || u.email?.split("@")[0] || "").trim()
  const firstName = displayName ? displayName.split(/\s+/)[0]?.toLowerCase() : ""

  if (displayName) {
    // 2. Find a name-matched roster row whose link is claimable. A row is
    //    claimable when it has no userId OR its userId is orphaned (no matching
    //    login row) — never steal a row that belongs to a live different login.
    const userIdRows = await db.select({ id: userTable.id }).from(userTable)
    const liveUserIds = new Set(userIdRows.map((r) => r.id))
    const all = await db.select().from(barbers)
    const claimable = all.filter(
      (b) => b.userId === null || !liveUserIds.has(b.userId),
    )
    const byName = (b: (typeof claimable)[number]) =>
      b.name.trim().toLowerCase() === displayName.toLowerCase()
    const byFirst = (b: (typeof claimable)[number]) =>
      b.name.trim().toLowerCase().split(/\s+/)[0] === firstName
    // Prefer active + full-name, then active + first-name, then any match.
    const match =
      claimable.find((b) => b.active && byName(b)) ??
      claimable.find((b) => b.active && byFirst(b)) ??
      claimable.find(byName) ??
      claimable.find(byFirst)
    if (match) {
      await db.update(barbers).set({ userId: u.id }).where(eq(barbers.id, match.id))
      return { ...match, userId: u.id }
    }
  }

  // 3. Leadership trio must never be locked out — provision their record.
  if (u.email && isLeadershipHolidayEmail(u.email)) {
    return ensureBarberForUser(u)
  }

  // 4. No barber presence and not leadership — an admin must link them.
  return null
}

/**
 * READ-ONLY mirror of resolveBarberForUser's matching — performs NO writes, so
 * it is safe to call on the hot path (getAccessUser runs on every authenticated
 * request). Returns true when the user already has, or could self-heal into, a
 * barber record. Used only to decide whether to show the Team Area nav link;
 * the actual link/provision write happens lazily on /team, the team actions, or
 * the diagnostic page via resolveBarberForUser.
 */
export async function hasOrCanClaimBarber(u: {
  id: string
  name?: string | null
  email?: string | null
}): Promise<boolean> {
  const existing = await getBarberForUser(u.id)
  if (existing) return true
  // Leadership are always entitled (they get provisioned on first /team visit).
  if (u.email && isLeadershipHolidayEmail(u.email)) return true

  const displayName = (u.name?.trim() || u.email?.split("@")[0] || "").trim()
  if (!displayName) return false
  const firstName = displayName.split(/\s+/)[0]?.toLowerCase()

  const userIdRows = await db.select({ id: userTable.id }).from(userTable)
  const liveUserIds = new Set(userIdRows.map((r) => r.id))
  const all = await db.select().from(barbers)
  return all.some((b) => {
    const free = b.userId === null || !liveUserIds.has(b.userId)
    if (!free) return false
    const n = b.name.trim().toLowerCase()
    return n === displayName.toLowerCase() || n.split(/\s+/)[0] === firstName
  })
}

/**
 * Resolve — and if necessary create — the barber record for a logged-in user.
 *
 * Any non-company login defaults to a barber. Rather than forcing an admin to
 * manually link every new starter before they can submit takings, this:
 *   1. returns the already-linked record if there is one;
 *   2. otherwise claims an existing unlinked roster record whose name matches
 *      the login's name (so pre-loaded roster entries like "Logan"/"Rossco"
 *      attach automatically);
 *   3. otherwise self-provisions a fresh barber record for them.
 * The result is that a barber can sign up and immediately enter their own week.
 */
export async function ensureBarberForUser(u: {
  id: string
  name?: string | null
  email?: string | null
}) {
  // 1. Already linked.
  const existing = await getBarberForUser(u.id)
  if (existing) return existing

  const displayName = (u.name?.trim() || u.email?.split("@")[0] || "New Barber").trim()
  const firstName = displayName.split(/\s+/)[0]?.toLowerCase()

  // 2. Try to claim an unlinked roster record by (case-insensitive) name —
  //    full name first, then first-name match.
  const unlinked = await db
    .select()
    .from(barbers)
    .where(and(eq(barbers.active, true), isNull(barbers.userId)))
  const match =
    unlinked.find((b) => b.name.trim().toLowerCase() === displayName.toLowerCase()) ??
    unlinked.find((b) => b.name.trim().toLowerCase().split(/\s+/)[0] === firstName)
  if (match) {
    await db.update(barbers).set({ userId: u.id }).where(eq(barbers.id, match.id))
    return { ...match, userId: u.id }
  }

  // 3. Self-provision a new barber record on the first available site.
  const [firstSite] = await db.select().from(sites).orderBy(asc(sites.id)).limit(1)
  const [created] = await db
    .insert(barbers)
    .values({
      name: displayName,
      siteId: firstSite?.id ?? 1,
      userId: u.id,
    })
    .returning()
  return created
}

/** Set a barber's assigned manager (runs their monthly 1-2-1). */
export async function setBarberManager(barberId: number, managerUserId: string | null) {
  await db.update(barbers).set({ managerUserId }).where(eq(barbers.id, barberId))
}

// --- Types -----------------------------------------------------------------

export type TakingsPoint = {
  weekEnding: string
  actual: number
  target: number
}

export type SelfView = {
  barber: {
    id: number
    name: string
    role: string
    siteName: string
    isApprentice: boolean
    startDate: string | null
  }
  submission: { weekEnding: string; submitted: boolean; total: number }
  takings: TakingsPoint[]
  holiday: {
    allowance: number
    taken: number
    remaining: number
    rag: Rag
    /** Max barbers allowed off at once at this site (Soresby 2, others 1). */
    siteHolidayCap: number
    /** This barber's live holiday bookings (Pending/Approved) for the leave
     *  year, so they can cancel or change them. Soonest-first. */
    bookings: {
      id: number
      startDate: string
      endDate: string
      days: number
      status: string
      reason: string | null
    }[]
  }
  sickness: { days: number; rag: Rag }
  nextOneToOne: { id: number; scheduledFor: Date; status: string } | null
  openCycle: {
    id: number
    period: string
    dueOn: string
    nominees: { id: number; name: string; email: string; status: string }[]
  } | null
  apprentice: ApprenticeStatus | null
}

export type ApprenticeStatus = {
  monthsIn: number
  gateDue: string // ISO date of the 3-month gate
  daysToGate: number
  pastGate: boolean
  rag: Rag
}

// --- Apprentice 3-month gate ------------------------------------------------

/** Apprentice gate: must be cutting + earning revenue by 3 months from start.
 *  We proxy "earning revenue" with any weekly takings recorded. */
export function apprenticeStatus(
  startDate: string | null,
  hasRevenue: boolean,
  now = new Date(),
): ApprenticeStatus | null {
  if (!startDate) return null
  const start = new Date(startDate + "T00:00:00")
  const gate = new Date(start)
  gate.setMonth(gate.getMonth() + 3)
  const msMonth = 1000 * 60 * 60 * 24 * 30.4375
  const monthsIn = Math.max(0, (now.getTime() - start.getTime()) / msMonth)
  const daysToGate = Math.ceil((gate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
  const pastGate = now >= gate
  // Green once earning; red if past the gate without revenue; amber while
  // still within the window and not yet earning.
  const rag: Rag = hasRevenue ? "green" : pastGate ? "red" : "amber"
  return {
    monthsIn: Math.round(monthsIn * 10) / 10,
    gateDue: gate.toISOString().slice(0, 10),
    daysToGate,
    pastGate,
    rag,
  }
}

// --- Self-service view ------------------------------------------------------

/** Everything a logged-in barber sees on their Team Area home. */
export async function getBarberSelfView(barberId: number): Promise<SelfView | null> {
  const [barber] = await db.select().from(barbers).where(eq(barbers.id, barberId))
  if (!barber) return null

  const [site] = await db.select().from(sites).where(eq(sites.id, barber.siteId))
  // Use the same canonical "current operating week" the dashboard and site
  // views use, so a barber who has just submitted sees their week as done here
  // too — not a calendar week that's drifted ahead of the live data.
  const week = await getCurrentOperatingWeek()
  const leaveYear = currentLeaveYear()

  // Last ~12 weeks of this barber's takings, oldest -> newest.
  const takingsRows = await db
    .select()
    .from(weeklyTakings)
    .where(eq(weeklyTakings.barberId, barberId))
    .orderBy(desc(weeklyTakings.weekEnding))
    .limit(12)
  const takings: TakingsPoint[] = takingsRows
    .slice()
    .reverse()
    .map((r) => ({
      weekEnding: r.weekEnding,
      actual: Number(r.total),
      target: RTB_TARGET,
    }))

  const thisWeekRow = takingsRows.find((r) => r.weekEnding === week)
  const submission = {
    weekEnding: week,
    submitted: Boolean(thisWeekRow),
    total: thisWeekRow ? Number(thisWeekRow.total) : 0,
  }

  // Holiday + sickness for the current leave year.
  const leaveRows = await db
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.barberId, barberId), eq(leaveRequests.leaveYear, leaveYear)))
  const holidayTaken = leaveRows
    .filter((r) => r.kind === "holiday" && r.status !== "Declined" && r.status !== "Cancelled")
    .reduce((s, r) => s + r.days, 0)
  const sicknessDays = leaveRows
    .filter((r) => r.kind === "sickness" && r.status !== "Cancelled")
    .reduce((s, r) => s + r.days, 0)
  const remaining = barber.holidayAllowance - holidayTaken

  // The barber's own holiday bookings for this leave year, so they can see and
  // cancel/change them. Declined + Cancelled are hidden (they no longer hold a
  // slot). Sorted soonest-first.
  const holidayBookings = leaveRows
    .filter((r) => r.kind === "holiday" && (r.status === "Pending" || r.status === "Approved"))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .map((r) => ({
      id: r.id,
      startDate: r.startDate,
      endDate: r.endDate,
      days: r.days,
      status: r.status,
      reason: r.reason,
    }))

  // Current-period 1-2-1 — matches the learning roster so the barber sees the
  // same status here as leadership sees in Learning Plans.
  const [next] = await db
    .select()
    .from(oneToOnes)
    .where(and(eq(oneToOnes.barberId, barberId), eq(oneToOnes.period, currentPeriod())))
    .orderBy(desc(oneToOnes.scheduledFor))
    .limit(1)

  // Open 360 cycle + nominees.
  const [cycle] = await db
    .select()
    .from(threeSixtyCycles)
    .where(and(eq(threeSixtyCycles.barberId, barberId), eq(threeSixtyCycles.status, "Open")))
    .orderBy(desc(threeSixtyCycles.openedOn))
    .limit(1)
  let openCycle: SelfView["openCycle"] = null
  if (cycle) {
    const nominees = await db
      .select()
      .from(threeSixtyNominees)
      .where(eq(threeSixtyNominees.cycleId, cycle.id))
      .orderBy(asc(threeSixtyNominees.id))
    openCycle = {
      id: cycle.id,
      period: cycle.period,
      dueOn: cycle.dueOn,
      nominees: nominees.map((n) => ({
        id: n.id,
        name: n.name,
        email: n.email,
        status: n.status,
      })),
    }
  }

  return {
    barber: {
      id: barber.id,
      name: barber.name,
      role: barber.role,
      siteName: normalizeSiteName(site?.name) ?? "—",
      isApprentice: barber.isApprentice,
      startDate: barber.startDate,
    },
    submission,
    takings,
    holiday: {
      allowance: barber.holidayAllowance,
      taken: holidayTaken,
      remaining,
      rag: ragForHoliday(remaining, barber.holidayAllowance),
      siteHolidayCap: site?.holidayCap ?? 1,
      bookings: holidayBookings,
    },
    sickness: { days: sicknessDays, rag: ragForSickness(sicknessDays) },
    nextOneToOne: next
      ? { id: next.id, scheduledFor: next.scheduledFor, status: next.status }
      : null,
    openCycle,
    apprentice: barber.isApprentice
      ? apprenticeStatus(barber.startDate, takingsRows.length > 0)
      : null,
  }
}

// --- Leadership roster ------------------------------------------------------

export type TeamRosterMember = {
  id: number
  name: string
  role: string
  siteId: number
  siteName: string
  isApprentice: boolean
  linked: boolean
  managerName: string | null
  holidayRemaining: number
  holidayRag: Rag
  sicknessDays: number
  sicknessRag: Rag
  oneToOneStatus: "Scheduled" | "Completed" | "Missed" | "None"
  threeSixtyOpen: boolean
  apprenticeRag: Rag | null
}

/** Full team roster for the leadership Team Area, grouped per member with
 *  their HR + cadence status rolled up for the current leave year. */
export async function getTeamRoster(): Promise<TeamRosterMember[]> {
  const barberRows = await db
    .select()
    .from(barbers)
    .where(eq(barbers.active, true))
    .orderBy(asc(barbers.name))
  const siteRows = await db.select().from(sites)
  const userRows = await db.select().from(userTable)
  const leaveYear = currentLeaveYear()

  const siteName = (id: number) =>
    normalizeSiteName(siteRows.find((s) => s.id === id)?.name) ?? "—"
  const userName = (id: string | null) =>
    id ? (userRows.find((u) => u.id === id)?.name ?? null) : null

  const out: TeamRosterMember[] = []
  for (const b of barberRows) {
    const leaveRows = await db
      .select()
      .from(leaveRequests)
      .where(and(eq(leaveRequests.barberId, b.id), eq(leaveRequests.leaveYear, leaveYear)))
  const holidayTaken = leaveRows
    .filter((r) => r.kind === "holiday" && r.status !== "Declined" && r.status !== "Cancelled")
    .reduce((s, r) => s + r.days, 0)
    const sicknessDays = leaveRows
      .filter((r) => r.kind === "sickness")
      .reduce((s, r) => s + r.days, 0)
    const remaining = b.holidayAllowance - holidayTaken

    const [next] = await db
      .select()
      .from(oneToOnes)
      .where(and(eq(oneToOnes.barberId, b.id), eq(oneToOnes.period, currentPeriod())))
      .orderBy(desc(oneToOnes.scheduledFor))
      .limit(1)
    const [openCyc] = await db
      .select()
      .from(threeSixtyCycles)
      .where(and(eq(threeSixtyCycles.barberId, b.id), eq(threeSixtyCycles.status, "Open")))
      .limit(1)
    const everReported = await db
      .select({ id: weeklyTakings.id })
      .from(weeklyTakings)
      .where(eq(weeklyTakings.barberId, b.id))
      .limit(1)

    out.push({
      id: b.id,
      name: b.name,
      role: b.role,
      siteId: b.siteId,
      siteName: siteName(b.siteId),
      isApprentice: b.isApprentice,
      linked: Boolean(b.userId),
      managerName: userName(b.managerUserId),
      holidayRemaining: remaining,
      holidayRag: ragForHoliday(remaining, b.holidayAllowance),
      sicknessDays,
      sicknessRag: ragForSickness(sicknessDays),
      oneToOneStatus: (next?.status as TeamRosterMember["oneToOneStatus"]) ?? "None",
      threeSixtyOpen: Boolean(openCyc),
      apprenticeRag: b.isApprentice
        ? (apprenticeStatus(b.startDate, everReported.length > 0)?.rag ?? null)
        : null,
    })
  }
  return out
}

export type TeamKpi = {
  code: string
  label: string
  value: string
  rag: Rag
  help: string
}

/** Headline Team Area KPIs, computed from the live roster. Surfaced as cards
 *  atop the leadership Team Area. */
export async function getTeamKpis(): Promise<TeamKpi[]> {
  const roster = await getTeamRoster()
  const count = roster.length || 1

  const sickGreen = roster.filter((m) => m.sicknessRag === "green").length
  const sickPct = Math.round((sickGreen / count) * 100)

  const oneToOneOk = roster.filter(
    (m) => m.oneToOneStatus === "Scheduled" || m.oneToOneStatus === "Completed",
  ).length
  const oneToOnePct = Math.round((oneToOneOk / count) * 100)

  const threeSixtyEngaged = roster.filter((m) => m.threeSixtyOpen).length

  const apprentices = roster.filter((m) => m.isApprentice)
  const apprenticeRed = apprentices.filter((m) => m.apprenticeRag === "red").length

  const pctRag = (pct: number): Rag => (pct >= 85 ? "green" : pct >= 60 ? "amber" : "red")

  return [
    {
      code: "team_sickness",
      label: "Sickness in range",
      value: `${sickPct}%`,
      rag: pctRag(sickPct),
      help: "Share of the team under the 5-day sickness threshold this leave year (0-4 green, 5 amber, 6+ red).",
    },
    {
      code: "team_one_to_one",
      label: "1-2-1s on track",
      value: `${oneToOnePct}%`,
      rag: pctRag(oneToOnePct),
      help: "Share of team members with a current monthly 1-2-1 scheduled or completed.",
    },
    {
      code: "team_360",
      label: "360s in progress",
      value: `${threeSixtyEngaged}/${roster.length}`,
      rag: "green",
      help: "Team members with an open 360 review cycle (auto-opened monthly ahead of the 1-2-1; 5 nominees each).",
    },
    {
      code: "team_apprentice",
      label: "Apprentices at risk",
      value: `${apprenticeRed}/${apprentices.length}`,
      rag: apprenticeRed === 0 ? "green" : apprenticeRed === 1 ? "amber" : "red",
      help: "Apprentices failing the 3-month cutting + revenue gate, flagged for a keep/separate decision.",
    },
  ]
}

/** Detail for one member, for the leadership member page. */
export async function getTeamMemberDetail(barberId: number) {
  const self = await getBarberSelfView(barberId)
  if (!self) return null
  const [barber] = await db.select().from(barbers).where(eq(barbers.id, barberId))
  const recentLeave = await db
    .select()
    .from(leaveRequests)
    .where(eq(leaveRequests.barberId, barberId))
    .orderBy(desc(leaveRequests.startDate))
    .limit(20)
  const oneToOneHistory = await db
    .select()
    .from(oneToOnes)
    .where(eq(oneToOnes.barberId, barberId))
    .orderBy(desc(oneToOnes.scheduledFor))
    .limit(12)
  return {
    self,
    managerUserId: barber?.managerUserId ?? null,
    userId: barber?.userId ?? null,
    holidayAllowance: barber?.holidayAllowance ?? 28,
    recentLeave,
    oneToOneHistory,
  }
}
