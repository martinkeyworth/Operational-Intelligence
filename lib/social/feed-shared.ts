// LTZ daily social feed snapshot: the daily crawl POSTs one JSON snapshot per
// day. Pure: parse + validate the snapshot as-is and normalise it into one row
// per account / page / Google profile / review listing so the brand views can
// query it. The raw JSON is stored alongside the rows untouched.

export const SOCIAL_FEED_MAX_BYTES = 2 * 1024 * 1024
export const SOCIAL_ROW_KINDS = ["instagram", "threads", "facebook", "google-profile", "google-reviews", "loop"] as const
export type SocialRowKind = (typeof SOCIAL_ROW_KINDS)[number]

export type SocialPost = {
  id: string
  /** YYYY-MM-DD the post went out, or null when the feed gave no date. */
  date: string | null
  /** ISO timestamp when the feed gave one. */
  at: string | null
  type: string | null
  url: string | null
}

export type SocialDayRow = {
  kind: SocialRowKind
  /** Stable key within the kind: username, page id, profile key or review key. */
  ref: string
  label: string
  url: string | null
  followers: number | null
  following: number | null
  postCountTotal: number | null
  newPostCount: number | null
  /** Followers change vs the previous snapshot, from diff_vs_previous when present. */
  followersDelta: number | null
  posts: SocialPost[]
  extra: Record<string, unknown>
}

export type ParsedSocialSnapshot =
  | { ok: true; date: string; rows: SocialDayRow[]; snapshot: Record<string, unknown> }
  | { ok: false; status: 400 | 413; reason: string }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null)

class Malformed extends Error {}

function num(v: unknown, field: string): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === "number" && Number.isFinite(v)) return v
  throw new Malformed(`${field} must be a number or null.`)
}

function isIsoDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

function postDate(v: unknown): { date: string | null; at: string | null } {
  if (typeof v === "number" && Number.isFinite(v)) {
    const ms = v > 1e12 ? v : v * 1000
    const iso = new Date(ms).toISOString()
    return { date: iso.slice(0, 10), at: iso }
  }
  const s = str(v)
  if (!s) return { date: null, at: null }
  const d = s.slice(0, 10)
  if (!isIsoDate(d)) return { date: null, at: null }
  return { date: d, at: s.length > 10 ? s : null }
}

/** One post entry, whatever shape the crawl used (an id string or an object). */
export function normalisePost(v: unknown): SocialPost | null {
  if (typeof v === "string" || typeof v === "number") {
    const id = String(v).trim()
    return id ? { id, date: null, at: null, type: null, url: null } : null
  }
  if (!isObj(v)) return null
  const id = str(v.id) ?? str(v.post_id) ?? str(v.shortcode) ?? str(v.media_id) ?? str(v.pk) ??
    (typeof v.id === "number" ? String(v.id) : null) ?? str(v.url) ?? str(v.permalink)
  if (!id) return null
  const when = postDate(v.date ?? v.posted_at ?? v.created_time ?? v.timestamp ?? v.taken_at ?? v.create_time ?? v.published_at)
  return {
    id,
    ...when,
    type: str(v.type) ?? str(v.media_type) ?? str(v.kind) ?? str(v.product_type),
    url: str(v.url) ?? str(v.permalink),
  }
}

function posts(...lists: unknown[]): SocialPost[] {
  const out = new Map<string, SocialPost>()
  for (const list of lists) {
    if (list === undefined || list === null) continue
    if (!Array.isArray(list)) throw new Malformed("Post lists must be arrays.")
    for (const item of list) {
      const p = normalisePost(item)
      if (p && !out.has(p.id)) out.set(p.id, p)
    }
  }
  return [...out.values()]
}

/** Followers change for one account from diff_vs_previous, whatever its nesting. */
export function followersDeltaFor(diff: unknown, refs: (string | null)[]): number | null {
  const keys = new Set(refs.filter((r): r is string => !!r).map((r) => r.toLowerCase()))
  if (!keys.size) return null
  const pick = (v: unknown): number | null => {
    if (typeof v === "number" && Number.isFinite(v)) return v
    if (!isObj(v)) return null
    for (const k of ["followers", "followers_delta", "followers_change", "followers_diff"]) {
      const n = v[k]
      if (typeof n === "number" && Number.isFinite(n)) return n
      if (isObj(n) && typeof n.delta === "number") return n.delta
    }
    return null
  }
  const seen = new Set<unknown>()
  const walk = (node: unknown, depth: number): number | null => {
    if (depth > 6 || seen.has(node)) return null
    seen.add(node)
    if (Array.isArray(node)) {
      for (const item of node) {
        if (isObj(item)) {
          const ids = [item.username, item.page_id, item.name, item.ref].map((x) => (x == null ? "" : String(x).toLowerCase()))
          if (ids.some((x) => x && keys.has(x))) {
            const n = pick(item)
            if (n !== null) return n
          }
        }
        const n = walk(item, depth + 1)
        if (n !== null) return n
      }
      return null
    }
    if (!isObj(node)) return null
    for (const [k, v] of Object.entries(node)) {
      if (keys.has(k.toLowerCase())) {
        const n = pick(v)
        if (n !== null) return n
      }
    }
    for (const v of Object.values(node)) {
      const n = walk(v, depth + 1)
      if (n !== null) return n
    }
    return null
  }
  return walk(diff, 0)
}

/**
 * Parse one daily snapshot exactly as the crawl sends it. Rejects anything that
 * is not the expected shape; never fills a missing figure with a guess.
 */
export function parseSocialSnapshot(rawBody: string): ParsedSocialSnapshot {
  if (Buffer.byteLength(rawBody, "utf8") > SOCIAL_FEED_MAX_BYTES) return { ok: false, status: 413, reason: "Snapshot too large." }
  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return { ok: false, status: 400, reason: "Body is not valid JSON." }
  }
  if (!isObj(body)) return { ok: false, status: 400, reason: "Snapshot must be a JSON object." }
  const date = str(body.date)
  if (!date || !isIsoDate(date)) return { ok: false, status: 400, reason: "date must be YYYY-MM-DD." }
  if (!Array.isArray(body.accounts)) return { ok: false, status: 400, reason: "accounts must be an array." }
  if (!isObj(body.facebook)) return { ok: false, status: 400, reason: "facebook must be an object." }
  if (body.replication_loop !== undefined && !isObj(body.replication_loop))
    return { ok: false, status: 400, reason: "replication_loop must be an object." }
  if (body.reviews !== undefined && !isObj(body.reviews)) return { ok: false, status: 400, reason: "reviews must be an object." }

  const diff = body.diff_vs_previous
  const rows: SocialDayRow[] = []
  try {
    body.accounts.forEach((a, i) => {
      if (!isObj(a)) throw new Malformed(`accounts[${i}] must be an object.`)
      const platform = str(a.platform)?.toLowerCase()
      const username = str(a.username)
      if (platform !== "instagram" && platform !== "threads")
        throw new Malformed(`accounts[${i}].platform must be Instagram or Threads.`)
      if (!username) throw new Malformed(`accounts[${i}].username is required.`)
      rows.push({
        kind: platform,
        ref: username.toLowerCase(),
        label: str(a.display_name) ?? username,
        url: str(a.url),
        followers: num(a.followers, `accounts[${i}].followers`),
        following: num(a.following, `accounts[${i}].following`),
        postCountTotal: num(a.post_count_total, `accounts[${i}].post_count_total`),
        newPostCount: num(a.new_posts_since_last_snapshot, `accounts[${i}].new_posts_since_last_snapshot`),
        followersDelta: followersDeltaFor(diff, [username]),
        posts: posts(a.new_posts),
        extra: { brand: str(a.brand), platform: str(a.platform) },
      })
    })

    const fb = body.facebook
    if (fb.pages !== undefined && !Array.isArray(fb.pages)) throw new Malformed("facebook.pages must be an array.")
    ;((fb.pages as unknown[] | undefined) ?? []).forEach((p, i) => {
      if (!isObj(p)) throw new Malformed(`facebook.pages[${i}] must be an object.`)
      const name = str(p.name)
      const pageId = p.page_id == null ? null : String(p.page_id).trim() || null
      const ref = pageId ?? str(p.username) ?? name
      if (!ref) throw new Malformed(`facebook.pages[${i}] needs a page_id, username or name.`)
      rows.push({
        kind: "facebook",
        ref,
        label: name ?? ref,
        url: str(p.url),
        followers: num(p.followers, `facebook.pages[${i}].followers`),
        following: null,
        postCountTotal: null,
        newPostCount: num(p.new_posts_since_last_snapshot, `facebook.pages[${i}].new_posts_since_last_snapshot`),
        followersDelta: followersDeltaFor(diff, [pageId, str(p.username), name]),
        posts: posts(p.new_posts, p.posts_in_last_7d),
        extra: { username: str(p.username), facebookStatus: str(fb.status), facebookDetail: str(fb.detail) },
      })
    })

    const loop = isObj(body.replication_loop) ? body.replication_loop : null
    if (loop) {
      if (loop.profiles !== undefined && !isObj(loop.profiles)) throw new Malformed("replication_loop.profiles must be an object.")
      for (const [key, prof] of Object.entries((loop.profiles as Obj | undefined) ?? {})) {
        if (!isObj(prof)) throw new Malformed(`replication_loop.profiles.${key} must be an object.`)
        rows.push({
          kind: "google-profile",
          ref: key.toLowerCase(),
          label: key,
          url: null,
          followers: null,
          following: null,
          postCountTotal: null,
          newPostCount: null,
          followersDelta: null,
          posts: posts(prof.google_media),
          extra: {
            facebookPostsSeen: num(prof.facebook_posts_seen_by_loop, `replication_loop.profiles.${key}.facebook_posts_seen_by_loop`),
            googleMirrored: num(prof.google_media_mirrored_count, `replication_loop.profiles.${key}.google_media_mirrored_count`),
            lastGooglePostUtc: str(prof.last_google_post_utc),
            reachable: typeof prof.reachable === "boolean" ? prof.reachable : null,
            googleMediaListed: Array.isArray(prof.google_media),
            googleMedia: Array.isArray(prof.google_media) ? prof.google_media : null,
          },
        })
      }
      if (loop.gaps_over_24h !== undefined && !Array.isArray(loop.gaps_over_24h))
        throw new Malformed("replication_loop.gaps_over_24h must be an array.")
      rows.push({
        kind: "loop",
        ref: "replication_loop",
        label: "Replication loop",
        url: null,
        followers: null,
        following: null,
        postCountTotal: null,
        newPostCount: null,
        followersDelta: null,
        posts: [],
        extra: {
          chainCompleteness: loop.chain_completeness ?? null,
          gapsOver24h: (loop.gaps_over_24h as unknown[] | undefined) ?? [],
          diff: isObj(diff) && "replication_loop" in diff ? diff.replication_loop : null,
        },
      })
    }

    const google = isObj(body.reviews) && isObj(body.reviews.google) ? body.reviews.google : null
    for (const [key, r] of Object.entries(google ?? {})) {
      if (!isObj(r)) throw new Malformed(`reviews.google.${key} must be an object.`)
      rows.push({
        kind: "google-reviews",
        ref: key.toLowerCase(),
        label: key,
        url: null,
        followers: null,
        following: null,
        postCountTotal: null,
        newPostCount: null,
        followersDelta: null,
        posts: [],
        extra: {
          rating: num(r.rating, `reviews.google.${key}.rating`),
          reviewCount: num(r.review_count, `reviews.google.${key}.review_count`),
          newReviews: num(r.new_reviews_since_last_snapshot, `reviews.google.${key}.new_reviews_since_last_snapshot`),
        },
      })
    }
  } catch (e) {
    if (e instanceof Malformed) return { ok: false, status: 400, reason: e.message }
    throw e
  }

  const keys = new Set<string>()
  for (const r of rows) {
    const k = `${r.kind}:${r.ref}`
    if (keys.has(k)) return { ok: false, status: 400, reason: `Duplicate ${r.kind} entry "${r.ref}".` }
    keys.add(k)
  }
  return { ok: true, date, rows, snapshot: body }
}
