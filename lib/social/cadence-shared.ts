// Required social cadence: one row per brand x platform x content type with a
// weekly minimum. Pure.
//
// The minimums are NOT new numbers. They are seeded from the weekly posting
// targets the app already scores against (lib/kpi-config.ts, held live in the
// `kpis` table): barbershop brands 3 posts/day = 21/week per platform
// (mkt_posts_*), Training Academy 1/day = 7/week per platform (trn_posts_*).
// Rows with no existing in-app target stay blank; blank is never a shortfall.

import { KPI_CATALOGUE } from "@/lib/kpi-config"
import { nextWeekEnding } from "@/lib/dates-shared"
import type { RoutedItem, RoutingDirectory } from "@/lib/routing/routing-shared"
import { PLATFORM_NAME, SOCIAL_BRANDS, isReel, isStory, type SocialBrandKey, type SocialPlatform, type SocialWeek } from "./brands-shared"

export const CONTENT_TYPES = [
  { key: "ig_grid", label: "Instagram grid post", platform: "instagram" },
  { key: "ig_reel", label: "Instagram Reel", platform: "instagram" },
  { key: "ig_stories", label: "Instagram Stories", platform: "instagram" },
  { key: "fb_post", label: "Facebook post", platform: "facebook" },
  { key: "google_post", label: "Google post / photo", platform: "google" },
] as const satisfies readonly { key: string; label: string; platform: SocialPlatform }[]
export type ContentType = (typeof CONTENT_TYPES)[number]["key"]
export const contentTypeLabel = (k: string) => CONTENT_TYPES.find((c) => c.key === k)?.label ?? k

/**
 * The cadence rows and the in-app KPI each is seeded from. No Instagram rows
 * for Woodseats (no Instagram by design) and no Google row for F.AF (excluded
 * from the Google loop). kpiCode null = no target exists in the app today.
 */
export const CADENCE_SEED: { brand: SocialBrandKey; contentType: ContentType; kpiCode: string | null }[] = [
  { brand: "chesterfield", contentType: "ig_grid", kpiCode: "mkt_posts_instagram" },
  { brand: "chesterfield", contentType: "ig_reel", kpiCode: null },
  { brand: "chesterfield", contentType: "ig_stories", kpiCode: null },
  { brand: "chesterfield", contentType: "fb_post", kpiCode: "mkt_posts_facebook" },
  { brand: "chesterfield", contentType: "google_post", kpiCode: "mkt_posts_google" },
  { brand: "woodseats", contentType: "fb_post", kpiCode: "mkt_posts_facebook" },
  { brand: "woodseats", contentType: "google_post", kpiCode: "mkt_posts_google" },
  { brand: "academy", contentType: "ig_grid", kpiCode: "trn_posts_instagram" },
  { brand: "academy", contentType: "ig_reel", kpiCode: null },
  { brand: "academy", contentType: "ig_stories", kpiCode: null },
  { brand: "academy", contentType: "fb_post", kpiCode: "trn_posts_facebook" },
  { brand: "academy", contentType: "google_post", kpiCode: "trn_posts_google" },
  { brand: "faf", contentType: "ig_grid", kpiCode: "mkt_posts_instagram" },
  { brand: "faf", contentType: "ig_reel", kpiCode: null },
  { brand: "faf", contentType: "ig_stories", kpiCode: null },
  // F.AF's in-app platform set (SOCIAL_PROFILE_BY_BRAND) has no Facebook, so no target exists.
  { brand: "faf", contentType: "fb_post", kpiCode: null },
  { brand: "group", contentType: "ig_grid", kpiCode: null },
  { brand: "group", contentType: "ig_reel", kpiCode: null },
  { brand: "group", contentType: "ig_stories", kpiCode: null },
  { brand: "group", contentType: "fb_post", kpiCode: null },
  { brand: "group", contentType: "google_post", kpiCode: null },
]

export type CadenceRow = {
  id: number | null
  brand: SocialBrandKey
  contentType: ContentType
  platform: SocialPlatform
  weeklyMinimum: number | null
  /** KPI code the minimum was seeded from, or null. */
  seededFrom: string | null
  updatedBy: string | null
  updatedAt: string | null
}

/** Minimum for a KPI code from the in-app catalogue (the same values the `kpis` table holds). */
export function catalogueMinimum(code: string | null): number | null {
  if (!code) return null
  const def = KPI_CATALOGUE.find((k) => k.code === code)
  return def ? def.green : null
}

/** Seed rows using a minimum lookup (live `kpis` table when available, catalogue otherwise). */
export function seededCadenceRows(minimumFor: (code: string) => number | null = catalogueMinimum): CadenceRow[] {
  return CADENCE_SEED.map((s) => ({
    id: null,
    brand: s.brand,
    contentType: s.contentType,
    platform: CONTENT_TYPES.find((c) => c.key === s.contentType)!.platform,
    weeklyMinimum: s.kpiCode ? minimumFor(s.kpiCode) : null,
    seededFrom: s.kpiCode,
    updatedBy: null,
    updatedAt: null,
  }))
}

export function validateMinimum(raw: string): { ok: true; value: number | null } | { ok: false; reason: string } {
  const t = raw.trim()
  if (t === "") return { ok: true, value: null }
  if (!/^\d{1,4}$/.test(t)) return { ok: false, reason: "Enter a whole number of posts (0 to 500), or leave blank." }
  const n = Number(t)
  if (n > 500) return { ok: false, reason: "Enter a whole number of posts (0 to 500), or leave blank." }
  return { ok: true, value: n }
}

export type CadenceLine = {
  row: CadenceRow
  brandLabel: string
  typeLabel: string
  actual: number | null
  state: "met" | "short" | "no-minimum" | "no-account" | "not-covered"
}

/** Actual posts of one content type for a brand in the week, summed from the daily intake. */
export function actualFor(week: SocialWeek, brand: SocialBrandKey, type: ContentType): number | null {
  const bw = week.brands.find((b) => b.brand === brand)
  if (!bw) return null
  const platform = CONTENT_TYPES.find((c) => c.key === type)!.platform
  const cell = bw.cells[platform]
  if (cell.state !== "tracked") return null
  if (type === "ig_grid") return cell.posts.filter((p) => !isStory(p)).length
  if (type === "ig_reel") return cell.posts.filter(isReel).length
  if (type === "ig_stories") return cell.posts.filter(isStory).length
  return cell.posts.length
}

export function evaluateCadence(rows: CadenceRow[], week: SocialWeek): CadenceLine[] {
  return rows.map((row) => {
    const actual = actualFor(week, row.brand, row.contentType)
    const base = {
      row,
      brandLabel: SOCIAL_BRANDS.find((b) => b.key === row.brand)?.label ?? row.brand,
      typeLabel: contentTypeLabel(row.contentType),
      actual,
    }
    if (row.weeklyMinimum === null) return { ...base, state: "no-minimum" as const }
    if (!week.covered) return { ...base, state: "not-covered" as const }
    if (actual === null) return { ...base, actual: 0, state: "short" as const }
    return { ...base, state: actual >= row.weeklyMinimum ? ("met" as const) : ("short" as const) }
  })
}

export const SOCIAL_PAGE = "/social"

/**
 * One shortfall action per short line, owned by the Marketing lead (Mario)
 * only, due at the next weekly close. Blank minimums and weeks the intake
 * does not fully cover never raise an action.
 */
export function shortfallActions(lines: CadenceLine[], weekEnding: string, dir: RoutingDirectory, today: string): RoutedItem[] {
  const ceoId = dir.ceo?.userId ?? null
  const owner = dir.marketing && dir.marketing.userId !== ceoId ? dir.marketing : null
  const fallback = dir.coo && dir.coo.userId !== ceoId ? dir.coo : null
  const who = owner ?? fallback
  if (!who) return []
  const due = nextWeekEnding(weekEnding)
  return lines
    .filter((l) => l.state === "short" && l.row.weeklyMinimum !== null)
    .map((l) => {
      const actual = l.actual ?? 0
      const need = l.row.weeklyMinimum as number
      return {
        key: `social-cadence:${weekEnding}:${l.row.brand}:${l.row.contentType}`,
        category: "Marketing" as const,
        title: `Close the ${l.typeLabel} shortfall for ${l.brandLabel}: ${actual} of ${need} in w/e ${weekEnding}`,
        detail: `${PLATFORM_NAME[l.row.platform]} cadence: required ${need}, actual ${actual} (from the daily social feed). Done when: the w/e ${due} close shows at least ${need} ${l.typeLabel}${need === 1 ? "" : "s"} for ${l.brandLabel}.`,
        href: `${SOCIAL_PAGE}?week=${weekEnding}#cadence`,
        siteId: SOCIAL_BRANDS.find((b) => b.key === l.row.brand)?.siteId ?? null,
        ownerUserIds: [who.userId],
        ownerLabel: who.name,
        rule: owner ? ("marketing" as const) : ("unrouted" as const),
        reason: owner ? "Social cadence is owned by the Marketing lead (Mario)" : "No Marketing lead on record: Cosmin's unrouted queue",
        unrouted: !owner,
        escalated: false,
        overdue: due < today,
        dueDate: due,
        createdAt: weekEnding,
      }
    })
}
