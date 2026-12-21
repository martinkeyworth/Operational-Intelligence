import "server-only"
import { asc } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, sites, user as userTable } from "@/lib/db/schema"
import { normalizeSiteName } from "@/lib/brands"
import type { DirectoryPerson } from "@/lib/people-tab-shared"
import { londonToday } from "@/lib/pay-rates"
import { loadEmploymentStatuses } from "@/lib/people/employment-type"
import { employmentStatus, type EmploymentStatus } from "@/lib/people/employment-type-shared"

/** Every person record (active and inactive), read-only. */
export async function loadDirectory(): Promise<DirectoryPerson[]> {
  const today = londonToday()
  const [barberRows, siteRows, userRows, employment] = await Promise.all([
    db.select().from(barbers).orderBy(asc(barbers.name)),
    db.select({ id: sites.id, name: sites.name }).from(sites),
    db.select({ id: userTable.id, name: userTable.name, suspendedAt: userTable.suspendedAt }).from(userTable),
    loadEmploymentStatuses(today).catch((e) => {
      console.error("[people-tab] employment type load failed", e)
      return new Map<number, EmploymentStatus>()
    }),
  ])
  const siteName = new Map(siteRows.map((s) => [s.id, normalizeSiteName(s.name) ?? s.name]))
  const users = new Map(userRows.map((u) => [u.id, u]))
  return barberRows.map((b) => ({
    id: b.id,
    name: b.name,
    role: b.role,
    siteId: b.siteId,
    siteName: siteName.get(b.siteId) ?? "—",
    managerUserId: b.managerUserId ?? null,
    managerName: b.managerUserId ? (users.get(b.managerUserId)?.name ?? null) : null,
    userId: b.userId ?? null,
    active: b.active,
    suspended: Boolean(b.userId && users.get(b.userId)?.suspendedAt),
    isApprentice: Boolean(b.isApprentice),
    employment: employment.get(b.id) ?? employmentStatus([], today),
  }))
}
