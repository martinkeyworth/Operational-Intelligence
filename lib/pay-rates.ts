import "server-only"
import { asc, desc, eq, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, barberPayRates, sites } from "@/lib/db/schema"

export type PayRateEntry = {
  id: number
  hourlyRate: number
  effectiveFrom: string
  reason: string | null
  setByName: string
  createdAt: string
}

export type PayRateRow = {
  barberId: number
  name: string
  siteName: string
  role: string
  isApprentice: boolean
  dateOfBirth: string | null
  apprenticeStartDate: string | null
  current: PayRateEntry | null
  next: PayRateEntry | null
  history: PayRateEntry[]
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
  return {
    id: r.id,
    hourlyRate: Number(r.hourlyRate),
    effectiveFrom: String(r.effectiveFrom),
    reason: r.reason,
    setByName: r.setByName,
    createdAt: r.createdAt.toISOString(),
  }
}

/** Every active barber with their current, scheduled and past hourly rates. */
export async function getPayRateRows(): Promise<PayRateRow[]> {
  const people = await db
    .select({
      id: barbers.id,
      name: barbers.name,
      role: barbers.role,
      isApprentice: barbers.isApprentice,
      dateOfBirth: barbers.dateOfBirth,
      apprenticeStartDate: barbers.apprenticeStartDate,
      siteName: sites.name,
    })
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .where(eq(barbers.active, true))
    .orderBy(asc(sites.name), asc(barbers.name))

  const ids = people.map((p) => p.id)
  const rates = ids.length
    ? await db
        .select()
        .from(barberPayRates)
        .where(inArray(barberPayRates.barberId, ids))
        .orderBy(desc(barberPayRates.effectiveFrom), desc(barberPayRates.createdAt))
    : []

  const today = londonToday()
  const byBarber = new Map<number, PayRateEntry[]>()
  for (const r of rates) {
    const list = byBarber.get(r.barberId) ?? []
    list.push(toEntry(r))
    byBarber.set(r.barberId, list)
  }

  const rows = people.map((p) => {
    const history = byBarber.get(p.id) ?? []
    const current = history.find((h) => h.effectiveFrom <= today) ?? null
    const future = history.filter((h) => h.effectiveFrom > today)
    const next = future.length ? future[future.length - 1] : null
    return {
      barberId: p.id,
      name: p.name,
      siteName: p.siteName ?? "No site",
      role: p.role,
      isApprentice: p.isApprentice,
      dateOfBirth: p.dateOfBirth ? String(p.dateOfBirth) : null,
      apprenticeStartDate: p.apprenticeStartDate ? String(p.apprenticeStartDate) : null,
      current,
      next,
      history,
    }
  })

  // Apprentices first: they are the employed staff this screen mainly serves.
  return rows.sort((a, b) => Number(b.isApprentice) - Number(a.isApprentice))
}
