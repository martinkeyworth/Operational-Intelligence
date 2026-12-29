// The only site names a person's site may take. People records store a
// site_id; this list guards writes so a person can never be filed under a
// name outside it (e.g. a mistyped "LTZ Horsby").
export const CANONICAL_SITE_NAMES = [
  "F.AF Cavendish",
  "LTZ Soresby",
  "LTZ Woodseats",
  "LTZ Training Academy",
] as const

export type CanonicalSiteName = (typeof CANONICAL_SITE_NAMES)[number]

export function isCanonicalSiteName(name: string | null | undefined): name is CanonicalSiteName {
  return !!name && (CANONICAL_SITE_NAMES as readonly string[]).includes(name.trim())
}

/** Site ids whose stored name is on the canonical list. */
export function canonicalSiteIds(sites: { id: number; name: string }[]): number[] {
  return sites.filter((s) => isCanonicalSiteName(s.name)).map((s) => s.id)
}

/** One manager label for a site, shared by the site page and Submissions. */
export function siteManagerLabel(managerName: string | null | undefined): string {
  const name = managerName?.trim()
  return name ? `${name} (Manager)` : "Site Manager"
}
