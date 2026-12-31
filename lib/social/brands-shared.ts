// Social / brand view (Mario's area). Pure: maps the daily feed rows onto the
// five brands and works out, per brand x platform, the week's posts, followers
// and movement, and the replication chain Instagram -> Facebook -> Google.
//
// Standing rules (shown on the page, enforced here):
// - Post ONCE to Instagram; it is replicated to Facebook, then Google.
// - Posts are counted per platform, never collapsed into a single source count.
// - Woodseats has no Instagram by design (the shared LTZ account is counted once, under Chesterfield).
// - F.AF is excluded from the Google loop by design (counted on Instagram / Facebook only).

import { addDaysIso } from "@/lib/dates-shared"
import type { SocialDayRow, SocialPost } from "./feed-shared"

export const SOCIAL_BRANDS = [
  { key: "chesterfield", label: "LTZ Barbers Chesterfield (Soresby)", siteId: 1 },
  { key: "woodseats", label: "LTZ Barbers Woodseats", siteId: 3 },
  { key: "academy", label: "LTZ Training Academy", siteId: 4 },
  { key: "faf", label: "F.AF Cavendish", siteId: 2 },
  { key: "group", label: "LTZ Group", siteId: null },
] as const
export type SocialBrandKey = (typeof SOCIAL_BRANDS)[number]["key"]
export type SocialPlatform = "instagram" | "facebook" | "google"
export const SOCIAL_PLATFORMS: SocialPlatform[] = ["instagram", "facebook", "google"]
export const PLATFORM_NAME: Record<SocialPlatform, string> = { instagram: "Instagram", facebook: "Facebook", google: "Google" }

export const SOCIAL_STANDING_RULES = [
  "Post once to Instagram. It is replicated to Facebook, then to Google.",
  "Posts are counted per platform, never collapsed into one source count.",
  "Woodseats has no Instagram by design. The shared lessthanzerobarbers account is counted once, under Chesterfield.",
  "F.AF is excluded from the Google loop by design. It is counted on Instagram and Facebook only.",
  "A post missing downstream more than 24 hours after it went out is flagged as a gap.",
]

export const SHARED_IG_ACCOUNT = "lessthanzerobarbers"

/** Platforms a brand is NOT on by design (shown, never counted as missing). */
export const NOT_BY_DESIGN: Partial<Record<SocialBrandKey, Partial<Record<SocialPlatform, string>>>> = {
  woodseats: { instagram: "No Instagram by design. The shared lessthanzerobarbers account is counted under Chesterfield." },
  faf: { google: "Excluded from the Google loop by design." },
}

const IG_ACCOUNTS: Record<string, SocialBrandKey> = {
  [SHARED_IG_ACCOUNT]: "chesterfield",
  theltzgroup: "group",
  ltz_training_academy_: "academy",
  "faf.byltz": "faf",
}

const GOOGLE_PROFILES: Record<string, SocialBrandKey> = { academy: "academy", chesterfield: "chesterfield", woodseats: "woodseats" }
const REVIEW_LISTINGS: Record<string, SocialBrandKey> = {
  soresby_street_chesterfield: "chesterfield",
  woodseats_sheffield: "woodseats",
}

export type RowHome =
  | { kind: "brand"; brand: SocialBrandKey; platform: SocialPlatform | "threads" | "reviews"; shared?: string }
  | { kind: "legacy"; note: string }
  | { kind: "unmapped" }

/** Where one feed row belongs. Never merges the shared or legacy accounts silently. */
export function homeOf(row: SocialDayRow): RowHome {
  if (row.kind === "instagram" || row.kind === "threads") {
    const brand = IG_ACCOUNTS[row.ref]
    if (!brand) return { kind: "unmapped" }
    const shared = row.ref === SHARED_IG_ACCOUNT ? "Shared account: Chesterfield (Soresby) + Woodseats" : undefined
    return { kind: "brand", brand, platform: row.kind, shared }
  }
  if (row.kind === "facebook") {
    const name = `${row.label} ${row.ref} ${String(row.extra.username ?? "")}`.toLowerCase()
    if (/sheffield|fulwood/.test(name)) return { kind: "legacy", note: "Legacy Sheffield (Fulwood Road) page, kept separate." }
    if (/woodseats/.test(name)) return { kind: "brand", brand: "woodseats", platform: "facebook" }
    if (/academy|training/.test(name)) return { kind: "brand", brand: "academy", platform: "facebook" }
    if (/chesterfield|soresby/.test(name)) return { kind: "brand", brand: "chesterfield", platform: "facebook" }
    if (/f\.?af|cavendish/.test(name)) return { kind: "brand", brand: "faf", platform: "facebook" }
    if (/ltz group|theltzgroup/.test(name)) return { kind: "brand", brand: "group", platform: "facebook" }
    return { kind: "unmapped" }
  }
  if (row.kind === "google-profile") {
    const brand = GOOGLE_PROFILES[row.ref]
    return brand ? { kind: "brand", brand, platform: "google" } : { kind: "unmapped" }
  }
  if (row.kind === "google-reviews") {
    const brand = REVIEW_LISTINGS[row.ref]
    return brand ? { kind: "brand", brand, platform: "reviews" } : { kind: "unmapped" }
  }
  return { kind: "unmapped" }
}

export type SocialDay = { date: string; rows: SocialDayRow[] }

export type PlatformCell = {
  platform: SocialPlatform
  state: "tracked" | "not-by-design" | "no-page"
  note: string | null
  accounts: { ref: string; label: string; url: string | null; shared: string | null }[]
  /** Distinct posts that went out in the week (by post date). */
  posts: SocialPost[]
  followers: number | null
  followersAtStart: number | null
  movement: number | null
  /** Change vs the previous snapshot on the latest day, as the crawl reported it. */
  latestDelta: number | null
  postCountTotal: number | null
  newOnLatestDay: number | null
}

export type ChainState = {
  applies: boolean
  note: string | null
  instagram: number | null
  facebook: number | null
  google: number | null
  loopFacebookSeen: number | null
  loopGoogleMirrored: number | null
  lastGooglePostUtc: string | null
  reachable: boolean | null
  gaps: string[]
}

export type BrandWeek = {
  brand: SocialBrandKey
  label: string
  cells: Record<SocialPlatform, PlatformCell>
  chain: ChainState
  reviews: { rating: number | null; reviewCount: number | null; newReviews: number | null; listing: string } | null
}

export type SocialWeek = {
  weekEnding: string
  weekStart: string
  latestSnapshot: string | null
  snapshotDates: string[]
  /** The week can be judged: a snapshot on/before its first day and one after its last day. */
  covered: boolean
  brands: BrandWeek[]
  legacy: { label: string; url: string | null; followers: number | null; posts: SocialPost[]; note: string }[]
  unmapped: { kind: string; ref: string; label: string }[]
  loop: { chainCompleteness: unknown; gapsOver24h: unknown[]; unassignedGaps: string[] } | null
  facebookStatus: string | null
  coverageLimits: unknown
}

const inWeek = (d: string | null, start: string, end: string) => !!d && d >= start && d <= end

export function isStory(p: SocialPost): boolean {
  return /story|stories/i.test(p.type ?? "")
}
export function isReel(p: SocialPost): boolean {
  return /reel|clip/i.test(p.type ?? "")
}

function gapText(g: unknown): string {
  if (typeof g === "string") return g
  if (g && typeof g === "object") {
    const o = g as Record<string, unknown>
    const parts = [o.profile, o.brand, o.platform, o.stage, o.post_id ?? o.id, o.detail ?? o.reason, o.hours ? `${o.hours}h` : null]
      .filter((x) => x !== undefined && x !== null && x !== "")
      .map(String)
    return parts.length ? parts.join(" · ") : JSON.stringify(g)
  }
  return String(g)
}

function gapProfile(g: unknown): string | null {
  if (!g || typeof g !== "object") return null
  const o = g as Record<string, unknown>
  const p = o.profile ?? o.brand ?? o.location
  return typeof p === "string" ? p.toLowerCase() : null
}

/**
 * Build the brand view for the Sun-Sat week ending `weekEnding` (a Saturday).
 * Posts are attributed by their own date; a snapshot the day after the week
 * closes is used so Saturday's posts are seen. Undated posts fall back to the
 * date of the snapshot that first listed them.
 */
export function buildSocialWeek(days: SocialDay[], weekEnding: string): SocialWeek {
  const weekStart = addDaysIso(weekEnding, -6)
  const horizon = addDaysIso(weekEnding, 1)
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date))
  const usable = sorted.filter((d) => d.date <= horizon)
  const latest = usable.at(-1) ?? null
  const before = usable.filter((d) => d.date < weekStart).at(-1) ?? null
  const windowDays = usable.filter((d) => d.date >= weekStart)
  const covered = !!sorted[0] && sorted[0].date <= weekStart && !!latest && latest.date >= horizon

  type Acc = { row: SocialDayRow; posts: Map<string, SocialPost>; startFollowers: number | null }
  const byKey = new Map<string, Acc>()
  const keyOf = (r: SocialDayRow) => `${r.kind}:${r.ref}`
  for (const r of before?.rows ?? []) byKey.set(keyOf(r), { row: r, posts: new Map(), startFollowers: r.followers })
  for (const day of windowDays) {
    for (const r of day.rows) {
      const acc = byKey.get(keyOf(r)) ?? { row: r, posts: new Map(), startFollowers: r.followers }
      acc.row = r
      for (const p of r.posts) {
        const dated = p.date ? p : { ...p, date: day.date }
        if (inWeek(dated.date, weekStart, weekEnding) && !acc.posts.has(p.id)) acc.posts.set(p.id, dated)
      }
      byKey.set(keyOf(r), acc)
    }
  }
  const latestKeys = new Set((latest?.rows ?? []).map(keyOf))
  const current = [...byKey.values()].filter((a) => latestKeys.has(keyOf(a.row)))

  const emptyCell = (platform: SocialPlatform, brand: SocialBrandKey): PlatformCell => {
    const design = NOT_BY_DESIGN[brand]?.[platform]
    return {
      platform,
      state: design ? "not-by-design" : "no-page",
      note: design ?? `No ${PLATFORM_NAME[platform]} ${platform === "google" ? "profile" : platform === "facebook" ? "page" : "account"} found in this snapshot.`,
      accounts: [],
      posts: [],
      followers: null,
      followersAtStart: null,
      movement: null,
      latestDelta: null,
      postCountTotal: null,
      newOnLatestDay: null,
    }
  }

  const brands: BrandWeek[] = SOCIAL_BRANDS.map((b) => ({
    brand: b.key,
    label: b.label,
    cells: {
      instagram: emptyCell("instagram", b.key),
      facebook: emptyCell("facebook", b.key),
      google: emptyCell("google", b.key),
    },
    chain: {
      applies: true, note: null, instagram: null, facebook: null, google: null,
      loopFacebookSeen: null, loopGoogleMirrored: null, lastGooglePostUtc: null, reachable: null, gaps: [],
    },
    reviews: null,
  }))
  const brandOf = (k: SocialBrandKey) => brands.find((b) => b.brand === k)!
  const legacy: SocialWeek["legacy"] = []
  const unmapped: SocialWeek["unmapped"] = []

  for (const acc of current) {
    const r = acc.row
    const home = homeOf(r)
    if (home.kind === "unmapped") {
      if (r.kind !== "loop") unmapped.push({ kind: r.kind, ref: r.ref, label: r.label })
      continue
    }
    if (home.kind === "legacy") {
      legacy.push({ label: r.label, url: r.url, followers: r.followers, posts: [...acc.posts.values()], note: home.note })
      continue
    }
    const bw = brandOf(home.brand)
    if (home.platform === "reviews") {
      bw.reviews = {
        rating: (r.extra.rating as number | null) ?? null,
        reviewCount: (r.extra.reviewCount as number | null) ?? null,
        newReviews: (r.extra.newReviews as number | null) ?? null,
        listing: r.ref,
      }
      continue
    }
    if (home.platform === "threads") continue
    const cell = bw.cells[home.platform]
    if (cell.state === "not-by-design") continue
    cell.state = "tracked"
    cell.note = null
    cell.accounts.push({ ref: r.ref, label: r.label, url: r.url, shared: home.shared ?? null })
    cell.posts.push(...acc.posts.values())
    if (home.platform === "google") {
      bw.chain.loopFacebookSeen = (r.extra.facebookPostsSeen as number | null) ?? null
      bw.chain.loopGoogleMirrored = (r.extra.googleMirrored as number | null) ?? null
      bw.chain.lastGooglePostUtc = (r.extra.lastGooglePostUtc as string | null) ?? null
      bw.chain.reachable = (r.extra.reachable as boolean | null) ?? null
      continue
    }
    if (r.followers !== null) cell.followers = (cell.followers ?? 0) + r.followers
    if (acc.startFollowers !== null) cell.followersAtStart = (cell.followersAtStart ?? 0) + acc.startFollowers
    if (r.followersDelta !== null) cell.latestDelta = (cell.latestDelta ?? 0) + r.followersDelta
    if (r.postCountTotal !== null) cell.postCountTotal = (cell.postCountTotal ?? 0) + r.postCountTotal
    if (r.newPostCount !== null) cell.newOnLatestDay = (cell.newOnLatestDay ?? 0) + r.newPostCount
  }

  const loopRow = latest?.rows.find((r) => r.kind === "loop") ?? null
  const loopGaps = (loopRow?.extra.gapsOver24h as unknown[] | undefined) ?? []
  const lastDay = latest?.date ?? weekEnding
  const stale = (p: SocialPost) => !!p.date && p.date < lastDay

  for (const bw of brands) {
    for (const cell of Object.values(bw.cells)) {
      if (cell.state !== "tracked" || cell.platform === "google") continue
      // Movement needs a start figure from before the week; on the first day of intake it equals today's figure.
      cell.movement = cell.followers !== null && cell.followersAtStart !== null && before ? cell.followers - cell.followersAtStart : null
    }
    const ig = bw.cells.instagram
    const fb = bw.cells.facebook
    const g = bw.cells.google
    const chain = bw.chain
    chain.instagram = ig.state === "tracked" ? ig.posts.filter((p) => !isStory(p)).length : null
    chain.facebook = fb.state === "tracked" ? fb.posts.length : null
    chain.google = g.state === "tracked" ? g.posts.length : null

    if (bw.brand === "faf") chain.note = "F.AF: Instagram -> Facebook only. Excluded from the Google loop by design."
    else if (bw.brand === "woodseats") chain.note = "Woodseats: no Instagram by design. The chain starts at Facebook -> Google."
    else if (bw.brand === "group") chain.note = "LTZ Group is not in the replication loop in this snapshot."
    if (bw.brand === "group") chain.applies = false

    // Instagram -> Facebook (count-based: the feed does not link post ids across platforms).
    if (ig.state === "tracked" && fb.state === "tracked" && bw.brand !== "woodseats") {
      const igStale = ig.posts.filter((p) => !isStory(p) && stale(p)).length
      const fbCount = fb.posts.length
      if (igStale > fbCount)
        chain.gaps.push(`${igStale - fbCount} Instagram ${igStale - fbCount === 1 ? "post" : "posts"} not seen on Facebook after 24 hours (count-based).`)
    } else if (ig.state === "tracked" && fb.state !== "tracked" && bw.brand !== "group") {
      const igStale = ig.posts.filter((p) => !isStory(p) && stale(p)).length
      if (igStale > 0) chain.gaps.push(`${igStale} Instagram ${igStale === 1 ? "post" : "posts"} with no Facebook page found to replicate to.`)
    }

    // Facebook -> Google (post-level when the loop lists the mirrored media).
    if (bw.brand !== "faf" && fb.state === "tracked" && g.state === "tracked") {
      const mirroredIds = new Set<string>()
      const googleRow = current.find((a) => a.row.kind === "google-profile" && homeOf(a.row).kind === "brand" &&
        (homeOf(a.row) as { brand: string }).brand === bw.brand)?.row
      const listed = (googleRow?.extra.googleMedia as unknown[] | null) ?? null
      for (const m of listed ?? []) {
        if (m && typeof m === "object") {
          const o = m as Record<string, unknown>
          for (const k of ["source_post_id", "facebook_post_id", "fb_post_id", "post_id"]) if (o[k] != null) mirroredIds.add(String(o[k]))
        }
      }
      if (listed && mirroredIds.size) {
        const missing = fb.posts.filter((p) => stale(p) && !mirroredIds.has(p.id))
        for (const p of missing) chain.gaps.push(`Facebook post ${p.id} (${p.date}) not on Google after 24 hours.`)
      } else if (chain.loopFacebookSeen !== null && chain.loopGoogleMirrored !== null && chain.loopGoogleMirrored < chain.loopFacebookSeen) {
        chain.gaps.push(`${chain.loopFacebookSeen - chain.loopGoogleMirrored} of ${chain.loopFacebookSeen} Facebook posts seen by the loop not mirrored to Google.`)
      }
    }

    for (const gap of loopGaps) {
      const prof = gapProfile(gap)
      if (prof !== null && (prof === bw.brand || GOOGLE_PROFILES[prof] === bw.brand)) chain.gaps.push(`Loop gap over 24h: ${gapText(gap)}`)
    }
    if (bw.chain.reachable === false) chain.gaps.push("Google profile not reachable by the loop.")
  }

  return {
    weekEnding,
    weekStart,
    latestSnapshot: latest?.date ?? null,
    snapshotDates: usable.map((d) => d.date),
    covered,
    brands,
    legacy,
    unmapped,
    loop: loopRow
      ? {
          chainCompleteness: loopRow.extra.chainCompleteness ?? null,
          gapsOver24h: loopGaps,
          unassignedGaps: loopGaps.filter((g) => {
            const p = gapProfile(g)
            return p === null || !(p in GOOGLE_PROFILES || SOCIAL_BRANDS.some((b) => b.key === p))
          }).map(gapText),
        }
      : null,
    facebookStatus: (latest?.rows.find((r) => r.kind === "facebook")?.extra.facebookStatus as string | null) ?? null,
    coverageLimits: null,
  }
}
