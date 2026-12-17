// Stage 14 brand separation. Pure, client-safe, tested.
// Every site, person, feed account, KPI and leadership section resolves to
// exactly one brand bucket. Shared items are labelled "group" explicitly.
// Anything that cannot be resolved goes to the unmapped queue (never LTZ).

export type Brand = "ltz" | "faf" | "training" | "hr"
export type BrandBucket = Brand | "group" | "unmapped"

export const BRANDS: Brand[] = ["ltz", "faf", "training", "hr"]
export const BUCKETS: BrandBucket[] = [...BRANDS, "group", "unmapped"]

export const BRAND_LABEL: Record<BrandBucket, string> = {
  ltz: "LTZ",
  faf: "F.AF",
  training: "Training",
  hr: "HR",
  group: "Group (shared)",
  unmapped: "Unmapped",
}

export const BRAND_DESCRIPTION: Record<BrandBucket, string> = {
  ltz: "Less Than Zero shops (Soresby, Woodseats).",
  faf: "F.AF Cavendish.",
  training: "LTZ Training Academy and training activity.",
  hr: "People and HR function.",
  group: "Shared across the group; counted once, never inside a brand.",
  unmapped: "No brand could be resolved. Waiting for Mario or Cosmin to map it.",
}

/** Who resolves the unmapped queue. */
export const UNMAPPED_OWNERS = ["mario@lessthanzerobarbers.com", "cosmin@lessthanzerobarbers.com"] as const

export function isBucket(v: unknown): v is BrandBucket {
  return typeof v === "string" && (BUCKETS as string[]).includes(v)
}

/** Parse a ?brand= filter. Unknown values mean "all brands". */
export function parseBrandFilter(v: string | string[] | undefined | null): BrandBucket | "all" {
  const s = Array.isArray(v) ? v[0] : v
  return isBucket(s) ? s : "all"
}

// ---- explicit mappings ------------------------------------------------------

export type MappingSubject = "site" | "person" | "feed-account" | "kpi"

/** A stored override (Stage 14 brand_mappings table). The latest non-retired row per subject wins. */
export type BrandMapping = {
  id: number
  subjectType: MappingSubject
  subjectKey: string
  bucket: Exclude<BrandBucket, "unmapped">
  retiredAt: string | null
}

export const mappingKey = (type: MappingSubject, key: string) => `${type}|${key}`

/** Active mappings indexed by subject. A subject with two active rows is a conflict and resolves to nothing. */
export function indexMappings(rows: readonly BrandMapping[]): { map: Map<string, BrandMapping["bucket"]>; conflicts: string[] } {
  const seen = new Map<string, BrandMapping[]>()
  for (const r of rows) {
    if (r.retiredAt) continue
    const k = mappingKey(r.subjectType, r.subjectKey)
    seen.set(k, [...(seen.get(k) ?? []), r])
  }
  const map = new Map<string, BrandMapping["bucket"]>()
  const conflicts: string[] = []
  for (const [k, list] of seen) {
    const buckets = new Set(list.map((r) => r.bucket))
    if (buckets.size === 1) map.set(k, list[0].bucket)
    else conflicts.push(k)
  }
  return { map, conflicts }
}

// ---- sites ------------------------------------------------------------------

export type SiteInfo = { id: number; name: string; brand: string | null; siteType: string | null }

/** The free-text sites.brand values seen live, normalised. Anything else is unmapped. */
export function brandFromLabel(label: string | null | undefined): Brand | null {
  const s = (label ?? "").trim().toLowerCase().replace(/\s+/g, " ")
  if (!s) return null
  if (s === "f.af" || s === "faf" || s.startsWith("f.af ")) return "faf"
  if (s === "less than zero" || s === "ltz" || s.startsWith("ltz ") || s.startsWith("less than zero ")) return "ltz"
  if (s === "training" || s === "ltz training" || s === "academy") return "training"
  if (s === "hr") return "hr"
  return null
}

/**
 * Site brand: explicit mapping, else a training-type site is Training (the
 * Academy is stored as "Less Than Zero" but is the Training brand), else the
 * normalised sites.brand label. Never defaults to LTZ.
 */
export function siteBucket(site: SiteInfo, mappings?: Map<string, BrandMapping["bucket"]>): BrandBucket {
  const m = mappings?.get(mappingKey("site", String(site.id)))
  if (m) return m
  if ((site.siteType ?? "").toLowerCase() === "training") return "training"
  return brandFromLabel(site.brand) ?? "unmapped"
}

export type SiteBrandIndex = { byId: Map<number, BrandBucket>; bySlug: Map<string, BrandBucket> }

export const siteSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

export function indexSites(sites: readonly SiteInfo[], mappings?: Map<string, BrandMapping["bucket"]>): SiteBrandIndex {
  const byId = new Map<number, BrandBucket>()
  const bySlug = new Map<string, BrandBucket>()
  for (const s of sites) {
    const b = siteBucket(s, mappings)
    byId.set(s.id, b)
    bySlug.set(siteSlug(s.name), b)
    bySlug.set(String(s.id), b)
  }
  return { byId, bySlug }
}

// ---- people -----------------------------------------------------------------

export type PersonInfo = { id: number; siteId: number | null }

/** A person belongs to their site's brand unless explicitly mapped (e.g. HR-function staff). */
export function personBucket(p: PersonInfo, sites: SiteBrandIndex, mappings?: Map<string, BrandMapping["bucket"]>): BrandBucket {
  const m = mappings?.get(mappingKey("person", String(p.id)))
  if (m) return m
  if (p.siteId == null) return "unmapped"
  return sites.byId.get(p.siteId) ?? "unmapped"
}

// ---- feed accounts ----------------------------------------------------------

/**
 * Feed records carry a dimension. "brand:<b>" and "channel:<b>" name the brand
 * directly, "site:<id|slug>" resolves through the site, "group" is explicit
 * group. Anything else ("all", unknown site) must be mapped as a feed account,
 * otherwise it is unmapped. Single-account feeds therefore stay unmapped until
 * Mario or Cosmin says which brand the account belongs to.
 */
export function dimensionBucket(
  source: string,
  dimension: string,
  sites: SiteBrandIndex,
  mappings?: Map<string, BrandMapping["bucket"]>,
): BrandBucket {
  const explicit = mappings?.get(mappingKey("feed-account", `${source}|${dimension}`))
  if (explicit) return explicit
  const [kind, rest] = dimension.split(":", 2)
  if ((kind === "brand" || kind === "channel") && rest) {
    if (rest === "group") return "group"
    return isBucket(rest) && rest !== "unmapped" ? rest : "unmapped"
  }
  if (kind === "site" && rest) return sites.bySlug.get(rest) ?? "unmapped"
  if (dimension === "group") return "group"
  return "unmapped"
}

// ---- reconciliation ---------------------------------------------------------

export type BucketTotals = Record<BrandBucket, number>

export const emptyTotals = (): BucketTotals => ({ ltz: 0, faf: 0, training: 0, hr: 0, group: 0, unmapped: 0 })

export function totalsBy<T>(items: readonly T[], bucketOf: (t: T) => BrandBucket, valueOf: (t: T) => number = () => 1): { totals: BucketTotals; total: number } {
  const totals = emptyTotals()
  let total = 0
  for (const it of items) {
    const v = valueOf(it)
    totals[bucketOf(it)] += v
    total += v
  }
  return { totals, total }
}

/** brand sum + group + unmapped must equal the total; a difference means something was counted twice or dropped. */
export function reconciles(t: { totals: BucketTotals; total: number }, epsilon = 1e-6): boolean {
  const sum = BUCKETS.reduce((s, b) => s + t.totals[b], 0)
  return Math.abs(sum - t.total) <= epsilon
}

export function brandSum(t: BucketTotals): number {
  return BRANDS.reduce((s, b) => s + t[b], 0)
}

/** Whether an item in bucket `b` is shown under filter `f`. "all" shows everything; group/unmapped only show under their own filter or all. */
export function inFilter(b: BrandBucket, f: BrandBucket | "all"): boolean {
  return f === "all" || f === b
}
