// Site headcount is calculated from person records, never typed in (Martin,
// 1 Jan 2027). A site's headcount = person records attached to that site whose
// status is active. Inactive, suspended and left records do not count, and a
// login with no person record is not a person on the site.

export type HeadcountPerson = {
  siteId: number
  active: boolean
  /** ISO date (YYYY-MM-DD) or null. */
  leavingDate: string | null
  /** Latest lifecycle state, e.g. "active", "suspended", "alumni", or null. */
  lifecycleState: string | null
}

export function countsTowardHeadcount(p: HeadcountPerson, today: string): boolean {
  if (!p.active) return false
  if (p.lifecycleState === "suspended") return false
  if (p.leavingDate && p.leavingDate.slice(0, 10) <= today) return false
  return true
}

export function siteHeadcounts(people: HeadcountPerson[], today: string): Map<number, number> {
  const counts = new Map<number, number>()
  for (const p of people) {
    if (!countsTowardHeadcount(p, today)) continue
    counts.set(p.siteId, (counts.get(p.siteId) ?? 0) + 1)
  }
  return counts
}

export function headcountFor(counts: Map<number, number>, siteId: number): number {
  return counts.get(siteId) ?? 0
}
