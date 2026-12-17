// Stage 11 source adapters. Read-only GETs/queries against each platform's
// documented API. Pure: env and fetch are injected, so contract tests run on
// recorded payload shapes with no credentials. With credentials absent an
// adapter returns "not-connected" and makes no request at all.
// Errors never include URLs, tokens or response bodies.

import type { FeedId } from "./registry-shared"
import type { IntakeItem } from "./intake-shared"

export type Env = (name: string) => string | undefined
export type Fetcher = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export type AdapterResult =
  | { status: "not-connected"; missing: string[] }
  | { status: "ok"; items: IntakeItem[] }
  | { status: "error"; error: string }

export type Adapter = { id: FeedId; required: string[]; run(env: Env, fetcher: Fetcher, nowMs: number): Promise<AdapterResult> }

const DAY = 86_400_000
const hourBucket = (nowMs: number) => new Date(Math.floor(nowMs / 3_600_000) * 3_600_000).toISOString()

/** A metric snapshot item; externalId is bucketed per hour so repeat polls dedupe. */
export function snap(metric: string, value: number, nowMs: number, dimension = "all"): IntakeItem {
  const asOf = new Date(nowMs).toISOString()
  return { kind: "metric", metric, externalId: `${metric}:${dimension}:${hourBucket(nowMs)}`, version: null, dimension, value, asOf }
}

class AdapterError extends Error {}

async function getJson(fetcher: Fetcher, label: string, url: string, init?: Parameters<Fetcher>[1]): Promise<Record<string, unknown>> {
  let res: Awaited<ReturnType<Fetcher>>
  try {
    res = await fetcher(url, init)
  } catch {
    throw new AdapterError(`${label}: network error`)
  }
  if (!res.ok) throw new AdapterError(`${label}: HTTP ${res.status}`)
  const body = await res.json().catch(() => null)
  if (!body || typeof body !== "object") throw new AdapterError(`${label}: unexpected response`)
  return body as Record<string, unknown>
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null)

function missingOf(env: Env, names: string[]): string[] {
  return names.filter((n) => !env(n))
}

async function guarded(id: FeedId, required: string[], env: Env, body: () => Promise<IntakeItem[]>): Promise<AdapterResult> {
  const missing = missingOf(env, required)
  if (missing.length) return { status: "not-connected", missing }
  try {
    return { status: "ok", items: await body() }
  } catch (e) {
    return { status: "error", error: e instanceof AdapterError ? e.message : `${id}: unexpected failure` }
  }
}

// ---- Google Business Profile ----------------------------------------------

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 }

/** Reviews list page → rating, count, new in 7 days, reply rate. Reviewer names and text are never read. */
export function parseGoogleReviews(body: Record<string, unknown>, nowMs: number, dimension: string): IntakeItem[] {
  const reviews = Array.isArray(body.reviews) ? (body.reviews as Record<string, unknown>[]) : []
  const rating = num(body.averageRating)
  const total = num(body.totalReviewCount) ?? reviews.length
  const since = nowMs - 7 * DAY
  const fresh = reviews.filter((r) => Date.parse(String(r.createTime ?? "")) > since).length
  const rated = reviews.filter((r) => STARS[String(r.starRating)] !== undefined)
  const replied = reviews.filter((r) => r.reviewReply && typeof r.reviewReply === "object").length
  const items = [snap("google.review_count", total, nowMs, dimension), snap("google.new_reviews_7d", fresh, nowMs, dimension)]
  if (rating !== null) items.push(snap("google.rating", rating, nowMs, dimension))
  else if (rated.length) items.push(snap("google.rating", rated.reduce((s, r) => s + STARS[String(r.starRating)], 0) / rated.length, nowMs, dimension))
  if (reviews.length) items.push(snap("google.response_rate", (replied / reviews.length) * 100, nowMs, dimension))
  return items
}

/** GOOGLE_BP_LOCATIONS = "siteId:locationId,siteId:locationId". */
export function parseLocations(v: string): { site: string; location: string }[] {
  return v
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const [site, location] = p.split(":")
      return { site: (site ?? "").replace(/[^a-z0-9_-]/gi, "").toLowerCase(), location: (location ?? "").replace(/[^0-9]/g, "") }
    })
    .filter((x) => x.site && x.location)
}

const GOOGLE_REQ = ["GOOGLE_BP_CLIENT_ID", "GOOGLE_BP_CLIENT_SECRET", "GOOGLE_BP_REFRESH_TOKEN", "GOOGLE_BP_ACCOUNT_ID", "GOOGLE_BP_LOCATIONS"]

export const googleBusiness: Adapter = {
  id: "google-business",
  required: GOOGLE_REQ,
  run: (env, fetcher, nowMs) =>
    guarded("google-business", GOOGLE_REQ, env, async () => {
      const token = await getJson(fetcher, "google token", "https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: env("GOOGLE_BP_CLIENT_ID")!,
          client_secret: env("GOOGLE_BP_CLIENT_SECRET")!,
          refresh_token: env("GOOGLE_BP_REFRESH_TOKEN")!,
          grant_type: "refresh_token",
        }).toString(),
      })
      const access = typeof token.access_token === "string" ? token.access_token : null
      if (!access) throw new AdapterError("google token: no access token returned")
      const account = env("GOOGLE_BP_ACCOUNT_ID")!.replace(/[^0-9]/g, "")
      const items: IntakeItem[] = []
      for (const loc of parseLocations(env("GOOGLE_BP_LOCATIONS")!)) {
        const body = await getJson(
          fetcher,
          `google reviews (${loc.site})`,
          `https://mybusiness.googleapis.com/v4/accounts/${account}/locations/${loc.location}/reviews?pageSize=50&orderBy=updateTime%20desc`,
          { headers: { authorization: `Bearer ${access}` } },
        )
        items.push(...parseGoogleReviews(body, nowMs, `site:${loc.site}`))
      }
      return items
    }),
}

// ---- Meta: Instagram + Facebook -------------------------------------------

const GRAPH = "https://graph.facebook.com/v21.0"

export function parseIgUser(body: Record<string, unknown>, nowMs: number): IntakeItem[] {
  const f = num(body.followers_count)
  return f === null ? [] : [snap("ig.followers", f, nowMs)]
}

export function parseIgMedia(body: Record<string, unknown>, nowMs: number): IntakeItem[] {
  const data = Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : []
  const recent = data.filter((m) => Date.parse(String(m.timestamp ?? "")) > nowMs - 7 * DAY)
  const engagement = recent.reduce((s, m) => s + (num(m.like_count) ?? 0) + (num(m.comments_count) ?? 0), 0)
  return [snap("ig.posts_7d", recent.length, nowMs), snap("ig.engagement_7d", engagement, nowMs)]
}

/** Insights response: data[].{name, values[].value} or data[].total_value.value. */
export function insightValue(body: Record<string, unknown>, name: string): number | null {
  const data = Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : []
  const row = data.find((d) => d.name === name)
  if (!row) return null
  const total = row.total_value as Record<string, unknown> | undefined
  if (total && num(total.value) !== null) return num(total.value)
  const values = Array.isArray(row.values) ? (row.values as Record<string, unknown>[]) : []
  return values.length ? num(values[values.length - 1].value) : null
}

const IG_REQ = ["META_GRAPH_ACCESS_TOKEN", "META_IG_USER_ID"]

export const instagram: Adapter = {
  id: "instagram",
  required: IG_REQ,
  run: (env, fetcher, nowMs) =>
    guarded("instagram", IG_REQ, env, async () => {
      const id = env("META_IG_USER_ID")!.replace(/[^0-9]/g, "")
      const auth = { headers: { authorization: `Bearer ${env("META_GRAPH_ACCESS_TOKEN")!}` } }
      const user = await getJson(fetcher, "instagram profile", `${GRAPH}/${id}?fields=followers_count,media_count`, auth)
      const media = await getJson(fetcher, "instagram media", `${GRAPH}/${id}/media?fields=id,timestamp,like_count,comments_count&limit=50`, auth)
      const insights = await getJson(fetcher, "instagram insights", `${GRAPH}/${id}/insights?metric=reach&period=day`, auth)
      const items = [...parseIgUser(user, nowMs), ...parseIgMedia(media, nowMs)]
      const reach = insightValue(insights, "reach")
      if (reach !== null) items.push(snap("ig.reach_1d", reach, nowMs))
      return items
    }),
}

export function parseFbPage(body: Record<string, unknown>, nowMs: number): IntakeItem[] {
  const items: IntakeItem[] = []
  const followers = num(body.followers_count) ?? num(body.fan_count)
  if (followers !== null) items.push(snap("fb.followers", followers, nowMs))
  const rating = num(body.overall_star_rating)
  if (rating !== null) items.push(snap("fb.rating", rating, nowMs))
  const count = num(body.rating_count)
  if (count !== null) items.push(snap("fb.rating_count", count, nowMs))
  return items
}

export function parseFbPosts(body: Record<string, unknown>, nowMs: number): IntakeItem[] {
  const data = Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : []
  return [snap("fb.posts_7d", data.filter((p) => Date.parse(String(p.created_time ?? "")) > nowMs - 7 * DAY).length, nowMs)]
}

const FB_REQ = ["META_GRAPH_ACCESS_TOKEN", "META_FB_PAGE_ID"]

export const facebook: Adapter = {
  id: "facebook",
  required: FB_REQ,
  run: (env, fetcher, nowMs) =>
    guarded("facebook", FB_REQ, env, async () => {
      const id = env("META_FB_PAGE_ID")!.replace(/[^0-9]/g, "")
      const auth = { headers: { authorization: `Bearer ${env("META_GRAPH_ACCESS_TOKEN")!}` } }
      const page = await getJson(fetcher, "facebook page", `${GRAPH}/${id}?fields=followers_count,fan_count,overall_star_rating,rating_count`, auth)
      const posts = await getJson(fetcher, "facebook posts", `${GRAPH}/${id}/posts?fields=id,created_time&limit=50`, auth)
      const insights = await getJson(fetcher, "facebook insights", `${GRAPH}/${id}/insights?metric=page_post_engagements&period=day`, auth)
      const items = [...parseFbPage(page, nowMs), ...parseFbPosts(posts, nowMs)]
      const eng = insightValue(insights, "page_post_engagements")
      if (eng !== null) items.push(snap("fb.engagement_1d", eng, nowMs))
      return items
    }),
}

// ---- Threads --------------------------------------------------------------

export function parseThreadsInsights(body: Record<string, unknown>, nowMs: number): IntakeItem[] {
  const items: IntakeItem[] = []
  const followers = insightValue(body, "followers_count")
  if (followers !== null) items.push(snap("threads.followers", followers, nowMs))
  const views = insightValue(body, "views")
  if (views !== null) items.push(snap("threads.views_1d", views, nowMs))
  return items
}

const TH_REQ = ["THREADS_ACCESS_TOKEN", "THREADS_USER_ID"]

export const threads: Adapter = {
  id: "threads",
  required: TH_REQ,
  run: (env, fetcher, nowMs) =>
    guarded("threads", TH_REQ, env, async () => {
      const id = env("THREADS_USER_ID")!.replace(/[^0-9]/g, "")
      const since = Math.floor((nowMs - DAY) / 1000)
      const body = await getJson(fetcher, "threads insights", `https://graph.threads.net/v1.0/${id}/threads_insights?metric=views,followers_count&since=${since}`, {
        headers: { authorization: `Bearer ${env("THREADS_ACCESS_TOKEN")!}` },
      })
      return parseThreadsInsights(body, nowMs)
    }),
}

// ---- LinkedIn -------------------------------------------------------------

export function parseLinkedInFollowers(body: Record<string, unknown>, nowMs: number): IntakeItem[] {
  const n = num(body.firstDegreeSize)
  return n === null ? [] : [snap("linkedin.followers", n, nowMs)]
}

export function parseLinkedInShareStats(body: Record<string, unknown>, nowMs: number): IntakeItem[] {
  const el = Array.isArray(body.elements) ? (body.elements[0] as Record<string, unknown> | undefined) : undefined
  const t = (el?.totalShareStatistics ?? null) as Record<string, unknown> | null
  if (!t) return []
  const items: IntakeItem[] = []
  const posts = num(t.shareCount)
  if (posts !== null) items.push(snap("linkedin.posts", posts, nowMs))
  const eng = num(t.engagement)
  if (eng !== null) items.push(snap("linkedin.engagement", eng * 100, nowMs))
  const imp = num(t.impressionCount)
  if (imp !== null) items.push(snap("linkedin.impressions", imp, nowMs))
  return items
}

const LI_REQ = ["LINKEDIN_ACCESS_TOKEN", "LINKEDIN_ORG_ID"]

export const linkedin: Adapter = {
  id: "linkedin",
  required: LI_REQ,
  run: (env, fetcher, nowMs) =>
    guarded("linkedin", LI_REQ, env, async () => {
      const org = encodeURIComponent(`urn:li:organization:${env("LINKEDIN_ORG_ID")!.replace(/[^0-9]/g, "")}`)
      const headers = { authorization: `Bearer ${env("LINKEDIN_ACCESS_TOKEN")!}`, "LinkedIn-Version": "202411", "X-Restli-Protocol-Version": "2.0.0" }
      const size = await getJson(fetcher, "linkedin followers", `https://api.linkedin.com/rest/networkSizes/${org}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, { headers })
      const stats = await getJson(fetcher, "linkedin share stats", `https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${org}`, { headers })
      return [...parseLinkedInFollowers(size, nowMs), ...parseLinkedInShareStats(stats, nowMs)]
    }),
}

// ---- Wix ------------------------------------------------------------------

/** Wix query responses report totals in pagingMetadata.total (or metadata.count for cursor paging). */
export function wixTotal(body: Record<string, unknown>, listKey: string): number {
  const pm = (body.pagingMetadata ?? body.metadata) as Record<string, unknown> | undefined
  const total = num(pm?.total) ?? num(pm?.count)
  if (total !== null) return total
  return Array.isArray(body[listKey]) ? (body[listKey] as unknown[]).length : 0
}

const WIX_REQ = ["WIX_API_KEY", "WIX_SITE_ID"]

export const wix: Adapter = {
  id: "wix",
  required: WIX_REQ,
  run: (env, fetcher, nowMs) =>
    guarded("wix", WIX_REQ, env, async () => {
      const headers = { authorization: env("WIX_API_KEY")!, "wix-site-id": env("WIX_SITE_ID")!, "content-type": "application/json" }
      const since = new Date(nowMs - 7 * DAY).toISOString()
      const contacts = await getJson(fetcher, "wix contacts", "https://www.wixapis.com/contacts/v4/contacts/query", {
        method: "POST",
        headers,
        body: JSON.stringify({ query: { paging: { limit: 1 } } }),
      })
      const bookings = await getJson(fetcher, "wix bookings", "https://www.wixapis.com/bookings/bookings-reader/v2/extended-bookings/query", {
        method: "POST",
        headers,
        body: JSON.stringify({ query: { filter: { createdDate: { $gte: since } }, paging: { limit: 100 } }, withBookingAllowedActions: false }),
      })
      const orders = await getJson(fetcher, "wix orders", "https://www.wixapis.com/ecom/v1/orders/search", {
        method: "POST",
        headers,
        body: JSON.stringify({ search: { filter: { createdDate: { $gte: since } }, cursorPaging: { limit: 100 } } }),
      })
      return [
        snap("wix.contacts", wixTotal(contacts, "contacts"), nowMs),
        snap("wix.bookings_7d", wixTotal(bookings, "extendedBookings"), nowMs),
        snap("wix.orders_7d", wixTotal(orders, "orders"), nowMs),
      ]
    }),
}

// ---- TikTok (watcher reference parser; no in-app adapter) -----------------

/** For the watcher: /v2/user/info response → snapshots. Kept here so the contract is tested. */
export function parseTikTokUser(body: Record<string, unknown>, nowMs: number): IntakeItem[] {
  const user = ((body.data as Record<string, unknown> | undefined)?.user ?? {}) as Record<string, unknown>
  const items: IntakeItem[] = []
  for (const [field, metric] of [["follower_count", "tiktok.followers"], ["video_count", "tiktok.videos"], ["likes_count", "tiktok.likes"]] as const) {
    const v = num(user[field])
    if (v !== null) items.push(snap(metric, v, nowMs))
  }
  return items
}

// ---- YouTube --------------------------------------------------------------

export const YOUTUBE_BRANDS = ["ltz", "faf", "training", "hr", "group"] as const
export type YoutubeBrand = (typeof YOUTUBE_BRANDS)[number]
export const youtubeChannelEnv = (b: YoutubeBrand) => `YOUTUBE_CHANNEL_ID_${b.toUpperCase()}`
export const YOUTUBE_OAUTH_ENV = ["YOUTUBE_OAUTH_CLIENT_ID", "YOUTUBE_OAUTH_CLIENT_SECRET", "YOUTUBE_OAUTH_REFRESH_TOKEN"] as const

const YT = "https://www.googleapis.com/youtube/v3"
const CHANNEL_RE = /^UC[\w-]{22}$/

/** Brand channels from env. A channel ID that isn't a valid UC... ID is ignored, never guessed. */
export function youtubeChannels(env: Env): { brand: YoutubeBrand; channelId: string }[] {
  const out: { brand: YoutubeBrand; channelId: string }[] = []
  for (const brand of YOUTUBE_BRANDS) {
    const v = (env(youtubeChannelEnv(brand)) ?? "").trim()
    if (CHANNEL_RE.test(v)) out.push({ brand, channelId: v })
  }
  return out
}

export type YoutubeChannelStats = { channelId: string; subscribers: number | null; views: number | null; videos: number | null; uploads: string | null }

/** channels.list → per-channel statistics. Hidden subscriber counts are reported as missing, never zero. */
export function parseYoutubeChannels(body: Record<string, unknown>): YoutubeChannelStats[] {
  const items = Array.isArray(body.items) ? (body.items as Record<string, unknown>[]) : []
  return items.map((it) => {
    const s = (it.statistics ?? {}) as Record<string, unknown>
    const cd = ((it.contentDetails as Record<string, unknown> | undefined)?.relatedPlaylists ?? {}) as Record<string, unknown>
    return {
      channelId: String(it.id ?? ""),
      subscribers: s.hiddenSubscriberCount === true ? null : num(s.subscriberCount),
      views: num(s.viewCount),
      videos: num(s.videoCount),
      uploads: typeof cd.uploads === "string" ? cd.uploads : null,
    }
  })
}

export type YoutubeUpload = { videoId: string; publishedAt: string }

/** playlistItems.list (uploads playlist) → recent uploads. */
export function parseYoutubeUploads(body: Record<string, unknown>): YoutubeUpload[] {
  const items = Array.isArray(body.items) ? (body.items as Record<string, unknown>[]) : []
  return items
    .map((it) => (it.contentDetails ?? {}) as Record<string, unknown>)
    .filter((c) => typeof c.videoId === "string" && Number.isFinite(Date.parse(String(c.videoPublishedAt ?? ""))))
    .map((c) => ({ videoId: String(c.videoId), publishedAt: new Date(String(c.videoPublishedAt)).toISOString() }))
}

/** videos.list (statistics) → views and engagement (likes + comments) per video. */
export function parseYoutubeVideos(body: Record<string, unknown>): Map<string, { views: number; engagement: number }> {
  const items = Array.isArray(body.items) ? (body.items as Record<string, unknown>[]) : []
  const out = new Map<string, { views: number; engagement: number }>()
  for (const it of items) {
    const s = (it.statistics ?? {}) as Record<string, unknown>
    out.set(String(it.id ?? ""), { views: num(s.viewCount) ?? 0, engagement: (num(s.likeCount) ?? 0) + (num(s.commentCount) ?? 0) })
  }
  return out
}

/** Analytics reports.query → total estimatedMinutesWatched, or null when absent. */
export function parseYoutubeWatchMinutes(body: Record<string, unknown>): number | null {
  const headers = Array.isArray(body.columnHeaders) ? (body.columnHeaders as Record<string, unknown>[]) : []
  const col = headers.findIndex((h) => h.name === "estimatedMinutesWatched")
  const rows = Array.isArray(body.rows) ? (body.rows as unknown[][]) : []
  if (col < 0 || rows.length === 0) return null
  return rows.reduce((s, r) => s + (num(r[col]) ?? 0), 0)
}

/** Snapshot items for one brand channel. Per-video publishes are events keyed by video ID (idempotent). */
export function youtubeItems(
  brand: YoutubeBrand,
  stats: YoutubeChannelStats,
  uploads: readonly YoutubeUpload[],
  videos: Map<string, { views: number; engagement: number }>,
  watchMinutes: number | null,
  nowMs: number,
): IntakeItem[] {
  const dim = `channel:${brand}`
  const items: IntakeItem[] = []
  if (stats.subscribers !== null) items.push(snap("youtube.subscribers", stats.subscribers, nowMs, dim))
  if (stats.views !== null) items.push(snap("youtube.views", stats.views, nowMs, dim))
  if (stats.videos !== null) items.push(snap("youtube.videos", stats.videos, nowMs, dim))
  const recent = uploads.filter((u) => Date.parse(u.publishedAt) > nowMs - 7 * DAY && Date.parse(u.publishedAt) <= nowMs)
  items.push(snap("youtube.videos_published_7d", recent.length, nowMs, dim))
  const recentStats = recent.map((u) => videos.get(u.videoId)).filter((v): v is { views: number; engagement: number } => !!v)
  items.push(snap("youtube.recent_video_views", recentStats.reduce((s, v) => s + v.views, 0), nowMs, dim))
  items.push(snap("youtube.recent_video_engagement", recentStats.reduce((s, v) => s + v.engagement, 0), nowMs, dim))
  const latest = uploads.reduce((m, u) => Math.max(m, Date.parse(u.publishedAt)), 0)
  if (latest > 0) items.push(snap("youtube.days_since_upload", Math.max(0, Math.floor((nowMs - latest) / DAY)), nowMs, dim))
  if (watchMinutes !== null) items.push(snap("youtube.watch_minutes_7d", watchMinutes, nowMs, dim))
  for (const u of recent) {
    items.push({ kind: "event", metric: "youtube.video_published", externalId: `yt:${u.videoId}`, version: null, dimension: dim, value: 1, asOf: u.publishedAt })
  }
  return items
}

export const youtube: Adapter = {
  id: "youtube",
  required: ["YOUTUBE_API_KEY"],
  run: async (env, fetcher, nowMs) => {
    const channels = youtubeChannels(env)
    const missing = [...(env("YOUTUBE_API_KEY") ? [] : ["YOUTUBE_API_KEY"]), ...(channels.length ? [] : ["YOUTUBE_CHANNEL_ID_<BRAND> (at least one)"])]
    if (missing.length) return { status: "not-connected", missing }
    try {
      const key = encodeURIComponent(env("YOUTUBE_API_KEY")!)
      const ids = channels.map((c) => c.channelId).join(",")
      const statsBody = await getJson(fetcher, "youtube channels", `${YT}/channels?part=statistics,contentDetails&id=${ids}&key=${key}`)
      const stats = new Map(parseYoutubeChannels(statsBody).map((s) => [s.channelId, s]))
      let access: string | null = null
      if (YOUTUBE_OAUTH_ENV.every((n) => env(n))) {
        const token = await getJson(fetcher, "youtube oauth token", "https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: env("YOUTUBE_OAUTH_CLIENT_ID")!,
            client_secret: env("YOUTUBE_OAUTH_CLIENT_SECRET")!,
            refresh_token: env("YOUTUBE_OAUTH_REFRESH_TOKEN")!,
            grant_type: "refresh_token",
          }).toString(),
        })
        access = typeof token.access_token === "string" ? token.access_token : null
      }
      const items: IntakeItem[] = []
      for (const ch of channels) {
        const s = stats.get(ch.channelId)
        if (!s) continue
        const uploads = s.uploads
          ? parseYoutubeUploads(await getJson(fetcher, `youtube uploads (${ch.brand})`, `${YT}/playlistItems?part=contentDetails&maxResults=25&playlistId=${encodeURIComponent(s.uploads)}&key=${key}`))
          : []
        const recentIds = uploads.filter((u) => Date.parse(u.publishedAt) > nowMs - 7 * DAY).map((u) => u.videoId)
        const videos = recentIds.length
          ? parseYoutubeVideos(await getJson(fetcher, `youtube videos (${ch.brand})`, `${YT}/videos?part=statistics&id=${recentIds.join(",")}&key=${key}`))
          : new Map()
        let watch: number | null = null
        if (access) {
          const end = new Date(nowMs).toISOString().slice(0, 10)
          const start = new Date(nowMs - 7 * DAY).toISOString().slice(0, 10)
          const body = await getJson(
            fetcher,
            `youtube analytics (${ch.brand})`,
            `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel%3D%3D${ch.channelId}&startDate=${start}&endDate=${end}&metrics=estimatedMinutesWatched`,
            { headers: { authorization: `Bearer ${access}` } },
          )
          watch = parseYoutubeWatchMinutes(body)
        }
        items.push(...youtubeItems(ch.brand, s, uploads, videos, watch, nowMs))
      }
      return { status: "ok", items }
    } catch (e) {
      return { status: "error", error: e instanceof AdapterError ? e.message : "youtube: unexpected failure" }
    }
  },
}

export const ADAPTERS: Adapter[] = [wix, googleBusiness, instagram, facebook, threads, linkedin, youtube]
