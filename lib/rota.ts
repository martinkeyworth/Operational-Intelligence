import "server-only"
import { and, asc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  apprenticeRotaChanges,
  apprenticeRotaPatterns,
  barbers,
  leaveRequests,
  sites,
} from "@/lib/db/schema"
import type { AccessUser } from "@/lib/access-types"
import { canManageApprentice, isRotaLeader } from "@/lib/access-rules"
import { londonToday } from "@/lib/pay-rates"
import {
  DAY_NAMES,
  breakMinutes,
  paidMinutes,
  shiftMinutes,
  weekDates,
  type Shift,
  type WeekPattern,
} from "@/lib/rota-shared"

export type RotaApprentice = { barberId: number; name: string; siteName: string }

export type RotaDay = {
  date: string
  dayName: string
  shift: Shift
  source: "pattern" | "change" | "none"
  changeReason: string | null
  leave: "holiday" | "sickness" | null
  shiftMins: number
  breakMins: number
  paidMins: number
}

export type RotaPatternEntry = {
  id: number
  effectiveFrom: string
  days: WeekPattern
  note: string | null
  shortNotice: boolean
  setByName: string
  acknowledgedAt: string | null
}

export type RotaChangeEntry = {
  id: number
  date: string
  shift: Shift
  reason: string
  shortNotice: boolean
  setByName: string
  acknowledgedAt: string | null
}

export type RotaView = {
  apprentice: RotaApprentice
  weekEnding: string
  days: RotaDay[]
  totalPaidMins: number
  patterns: RotaPatternEntry[]
  upcomingChanges: RotaChangeEntry[]
  pendingCount: number
}

function canManageAll(user: AccessUser): boolean {
  return isRotaLeader(user)
}

function sitesRun(user: AccessUser): number[] {
  return user.managedSiteIds ?? user.siteManagerSiteIds ?? []
}

/** Apprentices whose rota this user can edit: all for the five leaders, else those at sites they run. */
export async function getManageableApprentices(user: AccessUser): Promise<RotaApprentice[]> {
  const siteIds = sitesRun(user)
  if (!canManageAll(user) && siteIds.length === 0) return []
  const scope = canManageAll(user)
    ? and(eq(barbers.active, true), eq(barbers.isApprentice, true))
    : and(
        eq(barbers.active, true),
        eq(barbers.isApprentice, true),
        inArray(barbers.siteId, siteIds),
      )
  return db
    .select({ barberId: barbers.id, name: barbers.name, siteName: sites.name })
    .from(barbers)
    .innerJoin(sites, eq(sites.id, barbers.siteId))
    .where(scope)
    .orderBy(asc(sites.name), asc(barbers.name))
}

export async function canManageRotaFor(user: AccessUser, barberId: number): Promise<boolean> {
  const [row] = await db
    .select({ siteId: barbers.siteId, isApprentice: barbers.isApprentice, active: barbers.active })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  if (!row || !row.isApprentice) return false
  return canManageApprentice(user, { siteId: row.siteId, active: row.active })
}

export async function getApprentice(barberId: number): Promise<(RotaApprentice & { isApprentice: boolean }) | null> {
  const [row] = await db
    .select({ barberId: barbers.id, name: barbers.name, siteName: sites.name, isApprentice: barbers.isApprentice })
    .from(barbers)
    .innerJoin(sites, eq(sites.id, barbers.siteId))
    .where(and(eq(barbers.id, barberId), eq(barbers.active, true)))
  return row ?? null
}

function toPattern(r: typeof apprenticeRotaPatterns.$inferSelect): RotaPatternEntry {
  return {
    id: r.id,
    effectiveFrom: String(r.effectiveFrom),
    days: r.days,
    note: r.note,
    shortNotice: r.shortNotice,
    setByName: r.setByName,
    acknowledgedAt: r.acknowledgedAt ? r.acknowledgedAt.toISOString() : null,
  }
}

function toChange(r: typeof apprenticeRotaChanges.$inferSelect): RotaChangeEntry {
  return {
    id: r.id,
    date: String(r.date),
    shift: r.startTime && r.endTime ? { start: r.startTime, end: r.endTime } : null,
    reason: r.reason,
    shortNotice: r.shortNotice,
    setByName: r.setByName,
    acknowledgedAt: r.acknowledgedAt ? r.acknowledgedAt.toISOString() : null,
  }
}

/** Unconfirmed rota changes that still matter: future dates, or patterns not yet superseded. */
export async function getPendingRotaCount(barberId: number): Promise<number> {
  const today = londonToday()
  const [patterns, changes] = await Promise.all([
    db
      .select({ id: apprenticeRotaPatterns.id })
      .from(apprenticeRotaPatterns)
      .where(and(eq(apprenticeRotaPatterns.barberId, barberId), isNull(apprenticeRotaPatterns.acknowledgedAt))),
    db
      .select({ id: apprenticeRotaChanges.id })
      .from(apprenticeRotaChanges)
      .where(
        and(
          eq(apprenticeRotaChanges.barberId, barberId),
          isNull(apprenticeRotaChanges.acknowledgedAt),
          gte(apprenticeRotaChanges.date, today),
        ),
      ),
  ])
  return patterns.length + changes.length
}

export async function getRotaView(apprentice: RotaApprentice, weekEnding: string): Promise<RotaView> {
  const dates = weekDates(weekEnding)
  const weekStart = dates[0]
  const today = londonToday()

  const [patternRows, weekChanges, upcoming, leave, pendingCount] = await Promise.all([
    db
      .select()
      .from(apprenticeRotaPatterns)
      .where(eq(apprenticeRotaPatterns.barberId, apprentice.barberId))
      .orderBy(asc(apprenticeRotaPatterns.effectiveFrom)),
    db
      .select()
      .from(apprenticeRotaChanges)
      .where(
        and(
          eq(apprenticeRotaChanges.barberId, apprentice.barberId),
          gte(apprenticeRotaChanges.date, weekStart),
          lte(apprenticeRotaChanges.date, weekEnding),
        ),
      ),
    db
      .select()
      .from(apprenticeRotaChanges)
      .where(and(eq(apprenticeRotaChanges.barberId, apprentice.barberId), gte(apprenticeRotaChanges.date, today)))
      .orderBy(asc(apprenticeRotaChanges.date)),
    db
      .select({
        kind: leaveRequests.kind,
        startDate: leaveRequests.startDate,
        endDate: leaveRequests.endDate,
      })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.barberId, apprentice.barberId),
          lte(leaveRequests.startDate, weekEnding),
          gte(leaveRequests.endDate, weekStart),
          or(
            and(eq(leaveRequests.kind, "holiday"), eq(leaveRequests.status, "Approved")),
            and(eq(leaveRequests.kind, "sickness"), inArray(leaveRequests.status, ["Recorded", "Approved"])),
          ),
        ),
      ),
    getPendingRotaCount(apprentice.barberId),
  ])

  const patterns = patternRows.map(toPattern)
  const changeByDate = new Map(weekChanges.map((c) => [String(c.date), toChange(c)]))

  const days: RotaDay[] = dates.map((date, i) => {
    const pattern = [...patterns].reverse().find((p) => p.effectiveFrom <= date)
    const change = changeByDate.get(date)
    const shift: Shift = change ? change.shift : pattern ? (pattern.days[i] ?? null) : null
    const source: RotaDay["source"] = change ? "change" : pattern ? "pattern" : "none"
    const leaveRow = leave.find((l) => String(l.startDate) <= date && String(l.endDate) >= date)
    const leaveKind = leaveRow ? (leaveRow.kind === "sickness" ? "sickness" : "holiday") : null
    const mins = leaveKind ? 0 : shiftMinutes(shift)
    return {
      date,
      dayName: DAY_NAMES[i],
      shift,
      source,
      changeReason: change?.reason ?? null,
      leave: leaveKind,
      shiftMins: mins,
      breakMins: breakMinutes(mins),
      paidMins: paidMinutes(mins),
    }
  })

  return {
    apprentice,
    weekEnding,
    days,
    totalPaidMins: days.reduce((sum, d) => sum + d.paidMins, 0),
    patterns: [...patterns].reverse(),
    upcomingChanges: upcoming.map(toChange),
    pendingCount,
  }
}
