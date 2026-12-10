import { and, asc, eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, sites } from "@/lib/db/schema"

export type TeamSplitRow = {
  barberId: number
  name: string
  role: string
  siteName: string
  barberPct: number | null
  splitSetBy: string | null
  splitSetAt: string | null
}

/**
 * Read-only % splits for a manager's ACTIVE direct reports only (barbers whose
 * manager_user_id is this user). Never returns anyone outside their team.
 */
export async function getTeamSplits(managerUserId: string): Promise<TeamSplitRow[]> {
  const rows = await db
    .select({
      barberId: barbers.id,
      name: barbers.name,
      role: barbers.role,
      siteName: sites.name,
      barberPct: barbers.barberPct,
      splitSetBy: barbers.splitSetBy,
      splitSetAt: barbers.splitSetAt,
    })
    .from(barbers)
    .innerJoin(sites, eq(sites.id, barbers.siteId))
    .where(and(eq(barbers.managerUserId, managerUserId), eq(barbers.active, true)))
    .orderBy(asc(sites.name), asc(barbers.name))

  return rows.map((r) => ({
    ...r,
    barberPct: r.barberPct == null ? null : Number(r.barberPct),
    splitSetAt: r.splitSetAt ? new Date(r.splitSetAt).toISOString() : null,
  }))
}
