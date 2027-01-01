import "server-only"
import { db } from "@/lib/db"
import { sql } from "drizzle-orm"
import { londonToday } from "@/lib/dates-shared"
import { siteHeadcounts, headcountFor, type HeadcountPerson } from "@/lib/site-headcount-shared"

/** Live calculated headcount per site, from person records (see site-headcount-shared). */
export async function getSiteHeadcounts(): Promise<Map<number, number>> {
  const res = await db.execute(sql`
    select b.site_id, b.active, b.leaving_date::text as leaving_date,
      (select e.state from person_lifecycle_events e
        where e.barber_id = b.id
        order by e.effective_from desc, e.id desc limit 1) as lifecycle_state
    from barbers b
  `)
  const rows = ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[])) as Array<{
    site_id: number
    active: boolean
    leaving_date: string | null
    lifecycle_state: string | null
  }>
  const people: HeadcountPerson[] = rows.map((r) => ({
    siteId: Number(r.site_id),
    active: !!r.active,
    leavingDate: r.leaving_date,
    lifecycleState: r.lifecycle_state,
  }))
  return siteHeadcounts(people, londonToday())
}

export async function getSiteHeadcount(siteId: number): Promise<number> {
  return headcountFor(await getSiteHeadcounts(), siteId)
}
