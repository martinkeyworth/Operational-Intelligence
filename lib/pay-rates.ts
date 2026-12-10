import "server-only"
import { asc, desc, eq, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, barberPayRates, minimumWageRates, sites } from "@/lib/db/schema"
import {
  MIN_WAGE_BANDS,
  bandFor,
  bandLabel,
  weeklyWage,
  type MinWageBand,
} from "@/lib/pay-shared"

export type PayRateEntry = {
  id: number
  hourlyRate: number
  contractedHours: number | null
  weeklyWage: number | null
  effectiveFrom: string
  reason: string | null
  setByName: string
  acknowledgedAt: string | null
  createdAt: string
}

export type MinimumCheck = {
  band: MinWageBand | null
  bandLabel: string | null
  minimumRate: number | null
  missing: string | null
  below: boolean
}

export type PayRateRow = {
  barberId: number
  name: string
  siteName: string
  role: string
  isApprentice: boolean
  dateOfBirth: string | null
  apprenticeStartDate: string | null
  leavingDate: string | null
  current: PayRateEntry | null
  next: PayRateEntry | null
  history: PayRateEntry[]
  minimum: MinimumCheck
}

export type MinWageEntry = {
  id: number
  hourlyRate: number
  effectiveFrom: string
  reason: string | null
  setByName: string
  createdAt: string
}

export type MinWageBandRow = {
  band: MinWageBand
  label: string
  current: MinWageEntry | null
  next: MinWageEntry | null
  history: MinWageEntry[]
}

/** Today's date (YYYY-MM-DD) in UK time, so rates switch over at UK midnight. */
export function londonToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
}

function toEntry(r: typeof barberPayRates.$inferSelect): PayRateEntry {
  const rate = Number(r.hourlyRate)
  const hours = r.contractedHours == null ? null : Number(r.contractedHours)
  return {
    id: r.id,
    hourlyRate: rate,
    contractedHours: hours,
    weeklyWage: weeklyWage(rate, hours),
    effectiveFrom: String(r.effectiveFrom),
    reason: r.reason,
    setByName: r.setByName,
    acknowledgedAt: r.acknowledgedAt ? r.acknowledgedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }
}

/** Splits a newest-first history into the entry in force today and the next scheduled one. */
function splitByDate<T extends { effectiveFrom: string }>(history: T[], today: string) {
  const current = history.find((h) => h.effectiveFrom <= today) ?? null
  const future = history.filter((h) => h.effectiveFrom > today)
  return { current, next: future.length ? future[future.length - 1] : null }
}

export async function getMinimumWageBands(): Promise<MinWageBandRow[]> {
  const rows = await db
    .select()
    .from(minimumWageRates)
    .orderBy(desc(minimumWageRates.effectiveFrom), desc(minimumWageRates.createdAt))
  const today = londonToday()

  return MIN_WAGE_BANDS.map(({ key, label }) => {
    const history: MinWageEntry[] = rows
      .filter((r) => r.band === key)
      .map((r) => ({
        id: r.id,
        hourlyRate: Number(r.hourlyRate),
        effectiveFrom: String(r.effectiveFrom),
        reason: r.reason,
        setByName: r.setByName,
        createdAt: r.createdAt.toISOString(),
      }))
    return { band: key, label, ...splitByDate(history, today), history }
  })
}

function minimumCheck(
  person: { dateOfBirth: string | null; isApprentice: boolean; apprenticeStartDate: string | null },
  current: PayRateEntry | null,
  bands: MinWageBandRow[],
  today: string,
): MinimumCheck {
  const { band, missing } = bandFor(person, today)
  const minimumRate = band ? (bands.find((b) => b.band === band)?.current?.hourlyRate ?? null) : null
  return {
    band,
    bandLabel: band ? bandLabel(band) : null,
    minimumRate,
    missing,
    below: Boolean(current && minimumRate != null && current.hourlyRate < minimumRate),
  }
}

/** Every active barber with their current, scheduled and past pay terms. */
export async function getPayRateRows(): Promise<PayRateRow[]> {
  const people = await db
    .select({
      id: barbers.id,
      name: barbers.name,
      role: barbers.role,
      isApprentice: barbers.isApprentice,
      dateOfBirth: barbers.dateOfBirth,
      apprenticeStartDate: barbers.apprenticeStartDate,
      leavingDate: barbers.leavingDate,
      siteName: sites.name,
    })
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .where(eq(barbers.active, true))
    .orderBy(asc(sites.name), asc(barbers.name))

  const ids = people.map((p) => p.id)
  const [rates, bands] = await Promise.all([
    ids.length
      ? db
          .select()
          .from(barberPayRates)
          .where(inArray(barberPayRates.barberId, ids))
          .orderBy(desc(barberPayRates.effectiveFrom), desc(barberPayRates.createdAt))
      : Promise.resolve([]),
    getMinimumWageBands(),
  ])

  const today = londonToday()
  const byBarber = new Map<number, PayRateEntry[]>()
  for (const r of rates) {
    const list = byBarber.get(r.barberId) ?? []
    list.push(toEntry(r))
    byBarber.set(r.barberId, list)
  }

  const rows = people.map((p) => {
    const history = byBarber.get(p.id) ?? []
    const { current, next } = splitByDate(history, today)
    const person = {
      dateOfBirth: p.dateOfBirth ? String(p.dateOfBirth) : null,
      isApprentice: p.isApprentice,
      apprenticeStartDate: p.apprenticeStartDate ? String(p.apprenticeStartDate) : null,
    }
    return {
      barberId: p.id,
      name: p.name,
      siteName: p.siteName ?? "No site",
      role: p.role,
      ...person,
      leavingDate: p.leavingDate ? String(p.leavingDate) : null,
      current,
      next,
      history,
      minimum: minimumCheck(person, current, bands, today),
    }
  })

  // Employed staff (anyone with a rate) and apprentices first.
  const weight = (r: PayRateRow) => (r.history.length ? 2 : 0) + (r.isApprentice ? 1 : 0)
  return rows.sort((a, b) => weight(b) - weight(a))
}

export type MyPayTerms = {
  current: PayRateEntry | null
  next: PayRateEntry | null
}

/** The signed-in employee's own pay terms for the Team Area, or null if not employed. */
export async function getMyPayTerms(barberId: number): Promise<MyPayTerms | null> {
  const rows = await db
    .select()
    .from(barberPayRates)
    .where(eq(barberPayRates.barberId, barberId))
    .orderBy(desc(barberPayRates.effectiveFrom), desc(barberPayRates.createdAt))
  if (!rows.length) return null
  const { current, next } = splitByDate(rows.map(toEntry), londonToday())
  if (!current && !next) return null
  return { current, next }
}
