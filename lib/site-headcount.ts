import "server-only"
import { db } from "@/lib/db"
import { sql } from "drizzle-orm"
import { londonToday } from "@/lib/dates-shared"
import {
  academySiteId,
  siteHeadcounts,
  headcountFor,
  type HeadcountPerson,
} from "@/lib/site-headcount-shared"

function rowsOf<T>(res: unknown): T[] {
  return ((res as { rows?: unknown[] }).rows ?? (res as unknown[])) as T[]
}

/**
 * Live calculated headcount per site, from person records (see
 * site-headcount-shared). Active apprentices also count at the Academy.
 */
export async function getSiteHeadcounts(): Promise<Map<number, number>> {
  const [peopleRes, sitesRes] = await Promise.all([
    db.execute(sql`
      select b.site_id, b.active, b.is_apprentice, b.leaving_date::text as leaving_date,
        (select e.state from person_lifecycle_events e
          where e.barber_id = b.id
          order by e.effective_from desc, e.id desc limit 1) as lifecycle_state
      from barbers b
    `),
    db.execute(sql`select id, site_type from sites`),
  ])
  const people: HeadcountPerson[] = rowsOf<{
    site_id: number
    active: boolean
    is_apprentice: boolean | null
    leaving_date: string | null
    lifecycle_state: string | null
  }>(peopleRes).map((r) => ({
    siteId: Number(r.site_id),
    active: !!r.active,
    isApprentice: !!r.is_apprentice,
    leavingDate: r.leaving_date,
    lifecycleState: r.lifecycle_state,
  }))
  const academyId = academySiteId(
    rowsOf<{ id: number; site_type: string | null }>(sitesRes).map((s) => ({
      id: Number(s.id),
      siteType: s.site_type,
    })),
  )
  return siteHeadcounts(people, londonToday(), academyId)
}

export async function getSiteHeadcount(siteId: number): Promise<number> {
  return headcountFor(await getSiteHeadcounts(), siteId)
}
