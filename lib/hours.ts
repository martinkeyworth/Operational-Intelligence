import "server-only"
import { and, asc, desc, eq, gte, isNotNull, lte, or } from "drizzle-orm"
import { db } from "@/lib/db"
import { apprenticeWeeklyHours, barberPayRates, barbers, sites } from "@/lib/db/schema"
import type { AccessUser } from "@/lib/access-types"
import { londonToday } from "@/lib/pay-rates"
import { ageOn } from "@/lib/pay-shared"
import { getRotaView } from "@/lib/rota"
import { addDaysIso, breakMinutes, shiftMinutes } from "@/lib/rota-shared"
import { summariseWeek, type HoursDay, type HoursSummary } from "@/lib/hours-shared"

export type HoursPerson = {
  barberId: number
  name: string
  siteName: string
  active: boolean
  managerUserId: string | null
  dateOfBirth: string | null
  employedFrom: string | null
  leavingDate: string | null
}

export type HoursRecord = {
  id: number
  status: "draft" | "confirmed"
  note: string | null
  recordedByName: string
  confirmedAt: string | null
  confirmedByName: string | null
  reopenedAt: string | null
  reopenedByName: string | null
  reopenReason: string | null
  updatedAt: string
}

export type HoursWeek = {
  person: HoursPerson
  weekEnding: string
  days: HoursDay[]
  summary: HoursSummary
  contractedHours: number | null
  under18: boolean
  record: HoursRecord | null
  /** Rota-prefilled rather than saved. */
  isPrefill: boolean
}

function isHr(user: AccessUser): boolean {
  return user.isOwner || user.isHrLead
}

const LEAVER_WINDOW_DAYS = 56

const personColumns = {
  barberId: barbers.id,
  name: barbers.name,
  siteName: sites.name,
  active: barbers.active,
  managerUserId: barbers.managerUserId,
  dateOfBirth: barbers.dateOfBirth,
  startDate: barbers.startDate,
  apprenticeStartDate: barbers.apprenticeStartDate,
  leavingDate: barbers.leavingDate,
}

type PersonRow = {
  barberId: number
  name: string
  siteName: string | null
  active: boolean
  managerUserId: string | null
  dateOfBirth: string | Date | null
  startDate: string | Date | null
  apprenticeStartDate: string | Date | null
  leavingDate: string | Date | null
}

function toPerson(r: PersonRow): HoursPerson {
  const start = r.startDate ?? r.apprenticeStartDate
  return {
    barberId: r.barberId,
    name: r.name,
    siteName: r.siteName ?? "No site",
    active: r.active,
    managerUserId: r.managerUserId,
    dateOfBirth: r.dateOfBirth ? String(r.dateOfBirth) : null,
    employedFrom: start ? String(start) : null,
    leavingDate: r.leavingDate ? String(r.leavingDate) : null,
  }
}

/**
 * Apprentices whose hours this user can record. HR: every active apprentice
 * plus recent leavers (so a final week can still be recorded and paid).
 * Managers: their active direct reports.
 */
export async function getHoursPeople(user: AccessUser): Promise<HoursPerson[]> {
  const recentLeaver = and(
    isNotNull(barbers.leavingDate),
    gte(barbers.leavingDate, addDaysIso(londonToday(), -LEAVER_WINDOW_DAYS)),
  )
  const scope = isHr(user)
    ? and(eq(barbers.isApprentice, true), or(eq(barbers.active, true), recentLeaver))
    : and(eq(barbers.isApprentice, true), eq(barbers.active, true), eq(barbers.managerUserId, user.id))
  const rows = await db
    .select(personColumns)
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .where(scope)
    .orderBy(asc(sites.name), asc(barbers.name))
  return rows.map(toPerson)
}

export async function getHoursPerson(barberId: number): Promise<HoursPerson | null> {
  const [row] = await db
    .select(personColumns)
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .where(and(eq(barbers.id, barberId), eq(barbers.isApprentice, true)))
  return row ? toPerson(row) : null
}

/** Can this user record (edit / confirm) hours for this apprentice? */
export function canRecordHoursFor(user: AccessUser, person: HoursPerson): boolean {
  if (isHr(user)) return true
  return person.active && person.managerUserId === user.id
}

export function isEmployedOn(person: HoursPerson, date: string): boolean {
  if (person.employedFrom && date < person.employedFrom) return false
  if (person.leavingDate && date > person.leavingDate) return false
  return true
}

/** Contracted weekly hours from the pay terms in force at the end of the week. */
export async function contractedHoursFor(barberId: number, weekEnding: string): Promise<number | null> {
  const [row] = await db
    .select({ contractedHours: barberPayRates.contractedHours })
    .from(barberPayRates)
    .where(and(eq(barberPayRates.barberId, barberId), lte(barberPayRates.effectiveFrom, weekEnding)))
    .orderBy(desc(barberPayRates.effectiveFrom), desc(barberPayRates.createdAt))
    .limit(1)
  return row?.contractedHours == null ? null : Number(row.contractedHours)
}

/** The rota for a week, turned into a pre-filled hours sheet. */
export async function prefillFromRota(person: HoursPerson, weekEnding: string): Promise<HoursDay[]> {
  const rota = await getRotaView(
    { barberId: person.barberId, name: person.name, siteName: person.siteName },
    weekEnding,
  )
  return rota.days.map((d) => {
    const rotaPaidMins = d.shift ? Math.max(0, shiftMinutes(d.shift) - breakMinutes(shiftMinutes(d.shift))) : 0
    const base = {
      date: d.date,
      start: null,
      end: null,
      breakMins: 0,
      extraMins: 0,
      note: null,
      rotaShift: d.shift,
      rotaPaidMins,
    }
    if (!isEmployedOn(person, d.date)) return { ...base, kind: "not-employed" as const }
    if (d.leave === "holiday") return { ...base, kind: "holiday" as const }
    if (d.leave === "sickness") return { ...base, kind: "sickness" as const }
    if (!d.shift) return { ...base, kind: "off" as const }
    return {
      ...base,
      kind: "worked" as const,
      start: d.shift.start,
      end: d.shift.end,
      breakMins: d.breakMins,
    }
  })
}

function toRecord(r: typeof apprenticeWeeklyHours.$inferSelect): HoursRecord {
  return {
    id: r.id,
    status: r.status === "confirmed" ? "confirmed" : "draft",
    note: r.note,
    recordedByName: r.recordedByName,
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
    confirmedByName: r.confirmedByName,
    reopenedAt: r.reopenedAt?.toISOString() ?? null,
    reopenedByName: r.reopenedByName,
    reopenReason: r.reopenReason,
    updatedAt: r.updatedAt.toISOString(),
  }
}

export async function getHoursRow(barberId: number, weekEnding: string) {
  const [row] = await db
    .select()
    .from(apprenticeWeeklyHours)
    .where(and(eq(apprenticeWeeklyHours.barberId, barberId), eq(apprenticeWeeklyHours.weekEnding, weekEnding)))
  return row ?? null
}

export function isUnder18(person: HoursPerson, weekEnding: string): boolean {
  return person.dateOfBirth ? ageOn(person.dateOfBirth, weekEnding) < 18 : false
}

export async function getHoursWeek(person: HoursPerson, weekEnding: string): Promise<HoursWeek> {
  const [row, contractedHours] = await Promise.all([
    getHoursRow(person.barberId, weekEnding),
    contractedHoursFor(person.barberId, weekEnding),
  ])
  const under18 = isUnder18(person, weekEnding)
  const days = row ? (row.days as HoursDay[]) : await prefillFromRota(person, weekEnding)
  return {
    person,
    weekEnding,
    days,
    summary: summariseWeek(days, { contractedHours, under18 }),
    contractedHours,
    under18,
    record: row ? toRecord(row) : null,
    isPrefill: !row,
  }
}

export type HoursStatusRow = { barberId: number; status: "draft" | "confirmed"; paidMins: number }

/** Saved hours status for every apprentice in one week (for the HR wages view). */
export async function getHoursStatusForWeek(weekEnding: string): Promise<Map<number, HoursStatusRow>> {
  const rows = await db
    .select({
      barberId: apprenticeWeeklyHours.barberId,
      status: apprenticeWeeklyHours.status,
      paidMins: apprenticeWeeklyHours.paidMins,
    })
    .from(apprenticeWeeklyHours)
    .where(eq(apprenticeWeeklyHours.weekEnding, weekEnding))
  return new Map(
    rows.map((r) => [r.barberId, { ...r, status: r.status === "confirmed" ? "confirmed" : "draft" }]),
  )
}
