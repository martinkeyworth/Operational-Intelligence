// Site headcount is calculated from person records, never typed in (Martin,
// 1 Jan 2027). A site's headcount = person records attached to that site whose
// status is active. Inactive, suspended and left records do not count, and a
// login with no person record is not a person on the site.
//
// Apprentices also belong to the Academy (Martin, 1 Jan 2027: "attach
// apprentices to the academy"). This is an ADDITIONAL attachment derived from
// the person record, never a move: the apprentice still counts at their working
// site, and also counts at the Academy while they are an active apprentice.
// It is derived on every read, so it appears and disappears on its own when the
// apprentice flag or status changes.

export type HeadcountPerson = {
  siteId: number
  active: boolean
  /** ISO date (YYYY-MM-DD) or null. */
  leavingDate: string | null
  /** Latest lifecycle state, e.g. "active", "suspended", "alumni", or null. */
  lifecycleState: string | null
  /** barbers.is_apprentice. Optional so older callers default to not an apprentice. */
  isApprentice?: boolean
}

export type HeadcountSite = { id: number; siteType: string | null }

export function countsTowardHeadcount(p: HeadcountPerson, today: string): boolean {
  if (!p.active) return false
  if (p.lifecycleState === "suspended") return false
  if (p.leavingDate && p.leavingDate.slice(0, 10) <= today) return false
  return true
}

/** The Academy is the training site (lowest id if there were ever more than one). */
export function academySiteId(sites: HeadcountSite[]): number | null {
  const training = sites.filter((s) => s.siteType === "training").map((s) => s.id)
  return training.length ? Math.min(...training) : null
}

/**
 * The Academy attachment carried by a person record: present only for an
 * apprentice who currently counts (active, not suspended, not left), and only
 * when their working site is not already the Academy (never counted twice).
 */
export function academyAttachment(
  p: HeadcountPerson,
  academyId: number | null,
  today: string,
): number | null {
  if (academyId == null) return null
  if (!p.isApprentice) return null
  if (!countsTowardHeadcount(p, today)) return null
  if (p.siteId === academyId) return null
  return academyId
}

export function siteHeadcounts(
  people: HeadcountPerson[],
  today: string,
  academyId: number | null = null,
): Map<number, number> {
  const counts = new Map<number, number>()
  for (const p of people) {
    if (!countsTowardHeadcount(p, today)) continue
    counts.set(p.siteId, (counts.get(p.siteId) ?? 0) + 1)
    const academy = academyAttachment(p, academyId, today)
    if (academy != null) counts.set(academy, (counts.get(academy) ?? 0) + 1)
  }
  return counts
}

export function headcountFor(counts: Map<number, number>, siteId: number): number {
  return counts.get(siteId) ?? 0
}
