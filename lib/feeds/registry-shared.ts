// Stage 11 feed registry. Pure, client-safe, tested.
// One honest entry per source: who owns it, how it authenticates, what it
// genuinely exposes, and its status today. No entry pretends to be connected.

export type FeedArea = "customer" | "training" | "people" | "ops" | "strategy"

export const AREA_OWNERS: Record<FeedArea, { name: string; email: string; label: string }> = {
  customer: { name: "Mario", email: "mario@lessthanzerobarbers.com", label: "Customer loop" },
  training: { name: "Ravi", email: "ravi@lessthanzerobarbers.com", label: "Training" },
  people: { name: "Luke", email: "luke@lessthanzerobarbers.com", label: "People" },
  ops: { name: "Cosmin", email: "cosmin@lessthanzerobarbers.com", label: "Operations" },
  strategy: { name: "Martin", email: "martin@lessthanzerobarbers.com", label: "Strategy" },
}

export const FEED_AREAS = Object.keys(AREA_OWNERS) as FeedArea[]

/**
 * adapter: code here fetches once credentials exist (no-ops as "not connected" until then).
 * intake: an external watcher holds the platform credentials and POSTs signed snapshots.
 * manual: no usable API; structured, audited, expiring manual entry is the only path.
 * not-viable: no supported route for this need at all.
 * internal: derived live from this app's own records.
 */
export type FeedStatus = "adapter" | "intake" | "manual" | "not-viable" | "internal"

export const STATUS_LABEL: Record<FeedStatus, string> = {
  adapter: "Adapter implemented, awaiting credentials",
  intake: "Intake only (external watcher pushes)",
  manual: "Manual fallback only (no usable API)",
  "not-viable": "Not viable",
  internal: "Internal, derived live",
}

export type FeedId =
  | "wix" | "google-business" | "instagram" | "facebook" | "threads" | "linkedin" | "tiktok" | "youtube" | "booksy" | "assessments"
  | "people" | "payslip-confirmations" | "profit-splits" | "automation" | "training" | "recruitment" | "customer-loop" | "feed-health"

export type FeedDef = {
  id: FeedId
  label: string
  kind: "external" | "internal"
  /** Who owns the numbers and gets the exceptions. */
  owner: FeedArea
  /** Other owners who use this feed. */
  alsoServes: FeedArea[]
  status: FeedStatus
  statusReason: string
  need: string
  api: string
  auth: string
  /** Env var names the in-app adapter reads. Values are never shown. */
  envVars: string[]
  scopes: string[]
  prerequisites: string[]
  accountOwner: string
  rateLimit: string
  /** Expected update cadence and the age after which data counts as stale. */
  cadenceMinutes: number
  staleAfterMinutes: number
  /** Metric keys this source may write (intake rejects anything else). */
  metrics: string[]
  /** Needs this source genuinely cannot meet, and why. */
  unavailable: { need: string; reason: string }[]
  setupSteps: string[]
  watcher: string
}

/** HMAC secret env var that authorises a watcher to write this one source. */
export const intakeSecretEnv = (id: FeedId) => `FEED_INTAKE_SECRET_${id.toUpperCase().replace(/-/g, "_")}`

const HOUR = 60
const DAY = 24 * HOUR

const WATCHER_GENERIC =
  "Run the watcher outside the app (e.g. a small scheduled job you control). It holds the platform credentials, fetches the same read-only fields, and POSTs normalised snapshots to /api/feeds/intake signed with this source's intake secret. The app never sees the platform credentials."

export const FEEDS: FeedDef[] = [
  {
    id: "wix",
    label: "Wix (website)",
    kind: "external",
    owner: "customer",
    alsoServes: ["ops"],
    status: "adapter",
    statusReason:
      "Wix REST APIs support API-key access to contacts, bookings and eCommerce orders. Form submissions are better pushed by a Wix Automation webhook through the watcher.",
    need: "Website leads, bookings, orders and form submissions per period.",
    api: "Wix REST API: Contacts v4 query, Bookings extended-bookings query, eCommerce orders search.",
    auth: "Account-level API key plus the site ID header.",
    envVars: ["WIX_API_KEY", "WIX_SITE_ID"],
    scopes: ["Contacts: read", "Bookings: read", "eCommerce orders: read"],
    prerequisites: [
      "A Wix account owner/co-owner creates the API key in Wix Account Settings > API Keys, granting read-only permissions only.",
      "Members are customers on Wix: the adapter stores counts only, never contact names, emails or phone numbers.",
    ],
    accountOwner: "Mario (Wix site owner/co-owner).",
    rateLimit: "Wix applies per-site rate limits (roughly 200 requests/minute). One hourly poll uses 3 calls.",
    cadenceMinutes: HOUR,
    staleAfterMinutes: 6 * HOUR,
    metrics: ["wix.contacts", "wix.bookings_7d", "wix.orders_7d", "wix.form_submission"],
    unavailable: [
      {
        need: "Form submissions via the in-app adapter",
        reason: "The forms API is namespace-specific per form app; a Wix Automation 'form submitted' webhook to the watcher is simpler and pushes each submission as an event.",
      },
    ],
    setupSteps: [
      "In Wix: Account Settings > API Keys > Generate API Key. Tick read-only permissions for Contacts, Bookings and eCommerce.",
      "Copy the site ID from the Wix dashboard URL.",
      "In Vercel project settings, add WIX_API_KEY and WIX_SITE_ID (Production only).",
      "For form submissions: create a Wix Automation (trigger: form submitted, action: send HTTP request) pointed at your watcher, which forwards a signed wix.form_submission event without personal fields.",
    ],
    watcher: WATCHER_GENERIC,
  },
  {
    id: "google-business",
    label: "Google reviews (Business Profile)",
    kind: "external",
    owner: "customer",
    alsoServes: ["strategy"],
    status: "adapter",
    statusReason:
      "The Business Profile API lists reviews with average rating and total count. Access must be requested from Google first; until approved the quota is zero.",
    need: "Rating, review count, new reviews and reply rate per site.",
    api: "Google My Business API v4: accounts.locations.reviews.list.",
    auth: "OAuth 2.0 refresh token for a Google account that manages the profiles. Service accounts are not supported for Business Profile.",
    envVars: [
      "GOOGLE_BP_CLIENT_ID",
      "GOOGLE_BP_CLIENT_SECRET",
      "GOOGLE_BP_REFRESH_TOKEN",
      "GOOGLE_BP_ACCOUNT_ID",
      "GOOGLE_BP_LOCATIONS",
    ],
    scopes: ["https://www.googleapis.com/auth/business.manage"],
    prerequisites: [
      "Submit the Business Profile API access request form for the Google Cloud project and wait for approval.",
      "Enable 'My Business Account Management', 'My Business Business Information' and the reviews API in that project.",
      "The consenting Google account must be an owner or manager of every barbershop profile.",
    ],
    accountOwner: "Mario (profile manager), with Martin as owner on the Google Cloud project.",
    rateLimit: "Default 300 requests/minute per project once approved. An hourly poll uses one call per location.",
    cadenceMinutes: HOUR,
    staleAfterMinutes: 12 * HOUR,
    metrics: ["google.rating", "google.review_count", "google.new_reviews_7d", "google.response_rate"],
    unavailable: [],
    setupSteps: [
      "Create or pick a Google Cloud project; request Business Profile API access and wait for the approval email.",
      "Create an OAuth client (Web application). Run a one-off consent as the profile manager with the business.manage scope to obtain a refresh token.",
      "Look up the account ID and each location ID.",
      "Add GOOGLE_BP_CLIENT_ID, GOOGLE_BP_CLIENT_SECRET, GOOGLE_BP_REFRESH_TOKEN, GOOGLE_BP_ACCOUNT_ID and GOOGLE_BP_LOCATIONS (format siteId:locationId,siteId:locationId) in Vercel.",
    ],
    watcher: WATCHER_GENERIC,
  },
  {
    id: "instagram",
    label: "Instagram",
    kind: "external",
    owner: "customer",
    alsoServes: [],
    status: "adapter",
    statusReason: "The Instagram Graph API exposes followers, media and account insights for Business/Creator accounts linked to a Facebook Page.",
    need: "Followers, posts, engagement and reach.",
    api: "Meta Graph API: IG user fields, /media, /insights (reach).",
    auth: "Long-lived system-user access token from Meta Business Manager.",
    envVars: ["META_GRAPH_ACCESS_TOKEN", "META_IG_USER_ID"],
    scopes: ["instagram_basic", "instagram_manage_insights", "pages_show_list", "pages_read_engagement"],
    prerequisites: [
      "The Instagram account must be a Business or Creator account linked to the LTZ Facebook Page.",
      "A Meta app in LTZ's Business Manager. Standard access works while only LTZ's own assets are used; App Review is needed only if other businesses' accounts are added.",
    ],
    accountOwner: "Mario (account admin), Martin as Business Manager admin.",
    rateLimit: "Business Use Case rate limits based on account impressions; an hourly poll (3 calls) is well inside them.",
    cadenceMinutes: HOUR,
    staleAfterMinutes: 12 * HOUR,
    metrics: ["ig.followers", "ig.posts_7d", "ig.engagement_7d", "ig.reach_1d"],
    unavailable: [],
    setupSteps: [
      "In Meta Business Manager: create a system user, assign the Instagram account and Page, generate a non-expiring token with the listed scopes.",
      "Find the IG user ID via /me/accounts?fields=instagram_business_account.",
      "Add META_GRAPH_ACCESS_TOKEN and META_IG_USER_ID in Vercel.",
    ],
    watcher: WATCHER_GENERIC,
  },
  {
    id: "facebook",
    label: "Facebook Page",
    kind: "external",
    owner: "customer",
    alsoServes: [],
    status: "adapter",
    statusReason: "The Pages API exposes followers, star rating, rating count, posts and post engagement for a Page the token can manage.",
    need: "Followers, posts, engagement and recommendations.",
    api: "Meta Graph API: Page fields, /posts, /insights (page_post_engagements).",
    auth: "Same system-user token as Instagram, with the Page assigned.",
    envVars: ["META_GRAPH_ACCESS_TOKEN", "META_FB_PAGE_ID"],
    scopes: ["pages_show_list", "pages_read_engagement", "read_insights"],
    prerequisites: ["The system user must have the Page assigned in Business Manager."],
    accountOwner: "Mario (Page admin).",
    rateLimit: "Page rate limits scale with Page engagement; an hourly poll (3 calls) is well inside them.",
    cadenceMinutes: HOUR,
    staleAfterMinutes: 12 * HOUR,
    metrics: ["fb.followers", "fb.rating", "fb.rating_count", "fb.posts_7d", "fb.engagement_1d"],
    unavailable: [
      {
        need: "Page reach",
        reason: "Meta deprecated several Page impression metrics in 2025; reach is left out until a supported replacement metric is confirmed on a credentialed run.",
      },
      {
        need: "Recommendation text",
        reason: "Reviewers' text and names are personal data that no KPI needs; only rating and count are stored.",
      },
    ],
    setupSteps: ["Assign the Page to the system user from the Instagram step.", "Add META_FB_PAGE_ID in Vercel (the token is shared)."],
    watcher: WATCHER_GENERIC,
  },
  {
    id: "threads",
    label: "Threads",
    kind: "external",
    owner: "customer",
    alsoServes: [],
    status: "adapter",
    statusReason:
      "Meta's Threads API is a real supported path: user insights give views, likes, replies and followers. Its tokens last 60 days and must be refreshed, so a watcher is the more robust option.",
    need: "Followers and views.",
    api: "Threads API: /{threads-user-id}/threads_insights.",
    auth: "Long-lived Threads user token (60 days, refreshable).",
    envVars: ["THREADS_ACCESS_TOKEN", "THREADS_USER_ID"],
    scopes: ["threads_basic", "threads_manage_insights"],
    prerequisites: [
      "A Meta app with the Threads use case enabled; the LTZ Threads account added as a tester or the app approved.",
      "Someone must refresh the token before day 60, or use the watcher, which can refresh it itself.",
    ],
    accountOwner: "Mario.",
    rateLimit: "Threads API: 250 API-published posts per day (not used); insights calls are well within limits at hourly cadence.",
    cadenceMinutes: 6 * HOUR,
    staleAfterMinutes: DAY,
    metrics: ["threads.followers", "threads.views_1d"],
    unavailable: [],
    setupSteps: [
      "Enable the Threads use case on the Meta app; authorise the LTZ Threads account with the listed scopes.",
      "Exchange for a long-lived token; note the Threads user ID.",
      "Add THREADS_ACCESS_TOKEN and THREADS_USER_ID in Vercel and set a calendar reminder to refresh before 60 days, or run the watcher instead.",
    ],
    watcher: WATCHER_GENERIC,
  },
  {
    id: "linkedin",
    label: "LinkedIn company page",
    kind: "external",
    owner: "strategy",
    alsoServes: ["people", "training"],
    status: "adapter",
    statusReason:
      "Company follower counts and share statistics come from the Community Management API, which LinkedIn grants only on application. Recruiting data is partner-only (see below).",
    need: "Followers, posts and engagement; recruiting signals.",
    api: "LinkedIn REST: networkSizes (followers), organizationalEntityShareStatistics.",
    auth: "OAuth 2.0 member token of a company page admin (60 days; refresh tokens only for approved apps).",
    envVars: ["LINKEDIN_ACCESS_TOKEN", "LINKEDIN_ORG_ID"],
    scopes: ["r_organization_social", "rw_organization_admin"],
    prerequisites: [
      "Apply for the Community Management API on a LinkedIn developer app verified against the LTZ company page; approval needs a registered legal entity.",
      "The consenting member must be a Super admin of the company page.",
    ],
    accountOwner: "Martin (page Super admin).",
    rateLimit: "Application and member daily limits (in the hundreds/thousands); a 6-hourly poll uses 2 calls.",
    cadenceMinutes: 6 * HOUR,
    staleAfterMinutes: 2 * DAY,
    metrics: ["linkedin.followers", "linkedin.posts", "linkedin.engagement", "linkedin.impressions"],
    unavailable: [
      {
        need: "Recruiting signals (applicants, job views)",
        reason: "LinkedIn Talent Solutions APIs are restricted to approved ATS partners. Recruiting KPIs come from this app's own recruitment and job records instead.",
      },
    ],
    setupSteps: [
      "Create a LinkedIn developer app, verify it with the company page and request Community Management API access.",
      "Once approved, authorise as page Super admin with the listed scopes.",
      "Add LINKEDIN_ACCESS_TOKEN and LINKEDIN_ORG_ID in Vercel; refresh the token before 60 days, or run the watcher.",
    ],
    watcher: WATCHER_GENERIC,
  },
  {
    id: "tiktok",
    label: "TikTok",
    kind: "external",
    owner: "customer",
    alsoServes: [],
    status: "intake",
    statusReason:
      "The TikTok Display API gives follower, likes and video counts after app review, but its access tokens last 24 hours and refresh tokens may rotate. The app cannot safely persist a rotating secret, so a watcher must hold and refresh it.",
    need: "Followers, videos and likes.",
    api: "TikTok Display API: /v2/user/info (user.info.stats).",
    auth: "TikTok Login Kit OAuth; held by the watcher, not the app.",
    envVars: [],
    scopes: ["user.info.basic", "user.info.stats", "video.list"],
    prerequisites: ["TikTok for Developers app with Login Kit, approved by TikTok app review for the listed scopes."],
    accountOwner: "Mario.",
    rateLimit: "Display API per-endpoint limits (e.g. 600 requests/minute); daily polling is trivial.",
    cadenceMinutes: DAY,
    staleAfterMinutes: 3 * DAY,
    metrics: ["tiktok.followers", "tiktok.videos", "tiktok.likes"],
    unavailable: [
      {
        need: "Reach / video views by period",
        reason: "Account-level reach needs the TikTok Business API (business account + separate approval); not available through the Display API.",
      },
    ],
    setupSteps: [
      "Register a TikTok for Developers app with Login Kit and request the listed scopes in app review.",
      "Configure the watcher with the client key/secret and the authorised refresh token; it posts tiktok.* snapshots daily.",
    ],
    watcher: WATCHER_GENERIC,
  },
  {
    id: "youtube",
    label: "YouTube",
    kind: "external",
    owner: "customer",
    alsoServes: ["training", "strategy"],
    status: "adapter",
    statusReason:
      "The YouTube Data API v3 gives public channel statistics (subscribers, views, video count) and per-video statistics with an API key. Watch time needs the YouTube Analytics API with OAuth from the channel owner, so it is optional and only reported when those credentials exist. Mario's Muse watcher can push the same metrics instead.",
    need: "Subscribers, views, watch time, videos published, per-video views and engagement, posting cadence, per brand channel.",
    api: "YouTube Data API v3: channels.list (part=statistics,contentDetails), playlistItems.list (uploads), videos.list (part=statistics). Optional YouTube Analytics API v2 reports.query (estimatedMinutesWatched).",
    auth: "API key for public statistics; OAuth 2.0 refresh token of the channel owner for watch time (read-only scope).",
    envVars: ["YOUTUBE_API_KEY", "YOUTUBE_CHANNEL_ID_LTZ", "YOUTUBE_CHANNEL_ID_FAF", "YOUTUBE_CHANNEL_ID_TRAINING", "YOUTUBE_CHANNEL_ID_HR", "YOUTUBE_CHANNEL_ID_GROUP"],
    scopes: ["https://www.googleapis.com/auth/yt-analytics.readonly (watch time only)"],
    prerequisites: [
      "Enable 'YouTube Data API v3' (and 'YouTube Analytics API' for watch time) in a Google Cloud project; restrict the API key to those APIs.",
      "Each brand channel's ID (UC...) goes in YOUTUBE_CHANNEL_ID_<BRAND>. Only set the brands that have a channel; a channel without a brand variable is never counted.",
      "Watch time: the channel owner consents once with yt-analytics.readonly to produce YOUTUBE_OAUTH_REFRESH_TOKEN (with YOUTUBE_OAUTH_CLIENT_ID / YOUTUBE_OAUTH_CLIENT_SECRET).",
      "Read-only: no upload, comment or posting scope is ever requested.",
    ],
    accountOwner: "Mario (channel manager), Martin as Google Cloud project owner.",
    rateLimit:
      "Data API default quota 10,000 units/day per project. channels.list, playlistItems.list and videos.list cost 1 unit each, so one poll is about 3 units per channel (search.list, 100 units, is never used). A 6-hourly poll of 5 channels is about 60 units/day.",
    cadenceMinutes: 6 * HOUR,
    staleAfterMinutes: 2 * DAY,
    metrics: [
      "youtube.subscribers",
      "youtube.views",
      "youtube.videos",
      "youtube.videos_published_7d",
      "youtube.recent_video_views",
      "youtube.recent_video_engagement",
      "youtube.days_since_upload",
      "youtube.watch_minutes_7d",
      "youtube.video_published",
    ],
    unavailable: [
      {
        need: "Watch time with only an API key",
        reason: "Watch time is an Analytics API metric that needs the channel owner's OAuth consent; with an API key alone it is reported as not available, never estimated.",
      },
      {
        need: "Exact subscriber counts",
        reason: "The Data API rounds public subscriber counts to three significant figures; the figure is labelled as the API's rounded value.",
      },
    ],
    setupSteps: [
      "In Google Cloud: enable YouTube Data API v3, create an API key restricted to it, add it as YOUTUBE_API_KEY (Production only).",
      "For each brand with a channel, add YOUTUBE_CHANNEL_ID_LTZ / _FAF / _TRAINING / _HR / _GROUP with the channel ID.",
      "Optional watch time: enable YouTube Analytics API, create an OAuth client, consent as the channel owner with yt-analytics.readonly, add YOUTUBE_OAUTH_CLIENT_ID, YOUTUBE_OAUTH_CLIENT_SECRET, YOUTUBE_OAUTH_REFRESH_TOKEN.",
      "Or Mario's Muse watcher posts youtube.* snapshots signed with FEED_INTAKE_SECRET_YOUTUBE, using dimension channel:<brand>.",
    ],
    watcher:
      "Mario's Muse watcher may hold the YouTube credentials instead and POST signed youtube.* snapshots to /api/feeds/intake with source 'youtube'. Its secret (FEED_INTAKE_SECRET_YOUTUBE) only authorises the youtube source; it cannot post as Wix, Google or any other source. Every item must use dimension channel:<ltz|faf|training|hr|group>; anything else lands in the unmapped brand queue.",
  },
  {
    id: "booksy",
    label: "Booksy",
    kind: "external",
    owner: "customer",
    alsoServes: ["ops"],
    status: "manual",
    statusReason: "Booksy offers no public or partner API for merchant reviews or booking stats. Figures can only be read from the Booksy Biz app and entered with a source note.",
    need: "Booksy rating and review count per site.",
    api: "None available.",
    auth: "n/a",
    envVars: [],
    scopes: [],
    prerequisites: [],
    accountOwner: "Site managers read it; Mario owns the figures.",
    rateLimit: "n/a",
    cadenceMinutes: 7 * DAY,
    staleAfterMinutes: 14 * DAY,
    metrics: ["booksy.rating", "booksy.review_count"],
    unavailable: [{ need: "Any automated feed", reason: "No API exists for merchants." }],
    setupSteps: ["Enter Booksy figures weekly on Data feeds > Manual fallback, with the date read and a review-by date."],
    watcher: "Not applicable: there is no API for a watcher to call.",
  },
  {
    id: "assessments",
    label: "Apprenticeship assessments",
    kind: "external",
    owner: "training",
    alsoServes: ["strategy"],
    status: "manual",
    statusReason:
      "Practical and end-point assessments are recorded by assessors outside this app and there is no assessment system with an API to connect. If the provider's portal offers one later, register it as an adapter.",
    need: "Assessments passed per period.",
    api: "None available.",
    auth: "n/a",
    envVars: [],
    scopes: [],
    prerequisites: [],
    accountOwner: "Ravi.",
    rateLimit: "n/a",
    cadenceMinutes: 30 * DAY,
    staleAfterMinutes: 45 * DAY,
    metrics: ["training.assessments_passed"],
    unavailable: [{ need: "Any automated feed", reason: "No assessment system with an API is in use." }],
    setupSteps: ["Enter assessments passed monthly on Data feeds > Manual fallback, citing the assessor record."],
    watcher: "Not applicable: there is no system for a watcher to read.",
  },
  // ---- internal feeds: derived live from this app's own records ----------
  internal("people", "People system (headcount, FTE, lifecycle, gaps)", "people", ["strategy"], "Stage 10 people records and history.", ["people.headcount", "people.fte", "people.onboarding", "people.leavers_pending", "people.hr_gaps"]),
  internal("payslip-confirmations", "Payslip confirmations", "people", ["ops"], "Stage 8 confirmations on uploaded payslips.", ["people.confirmation_rate"]),
  internal("profit-splits", "Profit splits", "people", ["strategy"], "Barber % splits set by HR.", ["people.splits_set"]),
  internal("recruitment", "Recruitment pipeline", "people", ["strategy"], "Candidates and job postings recorded in the app (replaces LinkedIn recruiting data, which is partner-only).", ["people.candidates_open", "people.jobs_open"]),
  internal("training", "Training records", "training", ["strategy"], "Learning plan items, training learners and courses.", ["training.completions_30d", "training.overdue", "training.active_learners", "training.content_published_30d"]),
  internal("customer-loop", "Customer loop (Stage 9)", "customer", ["ops"], "Customer signals logged or pushed into the Stage 9 loop.", ["customer.open_signals"]),
  internal("automation", "Automation exceptions and cadence", "ops", ["strategy"], "Open compliance issues and cadence attestations.", ["ops.compliance_open", "ops.cadence_attested_30d"]),
  internal("feed-health", "Feed and queue health", "ops", [], "This stage's own feed registry, runs and intake queue.", ["ops.feeds_fresh", "ops.queue_backlog", "ops.queue_dead"]),
]

function internal(id: FeedId, label: string, owner: FeedArea, alsoServes: FeedArea[], need: string, metrics: string[]): FeedDef {
  return {
    id,
    label,
    kind: "internal",
    owner,
    alsoServes,
    status: "internal",
    statusReason: "Read directly from this app's database at request time; nothing is typed in.",
    need,
    api: "Internal database",
    auth: "n/a (server-side read)",
    envVars: [],
    scopes: [],
    prerequisites: [],
    accountOwner: AREA_OWNERS[owner].name,
    rateLimit: "n/a",
    cadenceMinutes: 0,
    staleAfterMinutes: 0,
    metrics,
    unavailable: [],
    setupSteps: [],
    watcher: "Not needed.",
  }
}

export function feedById(id: string): FeedDef | undefined {
  return FEEDS.find((f) => f.id === id)
}

export function feedForMetric(metric: string): FeedDef | undefined {
  return FEEDS.find((f) => f.metrics.includes(metric))
}

/** External sources that can receive signed intake (everything except manual-only and internal). */
export const INTAKE_SOURCES = FEEDS.filter((f) => f.kind === "external" && f.status !== "manual" && f.status !== "not-viable").map(
  (f) => f.id,
)

export type EnvPresence = (name: string) => boolean

/**
 * Whether a feed has what it needs to receive data. Reads env var presence
 * only (never values). Internal feeds are always connected.
 */
export function connection(feed: FeedDef, has: EnvPresence): { connected: boolean; via: "adapter" | "watcher" | "internal" | null; missing: string[] } {
  if (feed.kind === "internal") return { connected: true, via: "internal", missing: [] }
  if (feed.status === "manual" || feed.status === "not-viable") return { connected: false, via: null, missing: [] }
  const watcherSecret = intakeSecretEnv(feed.id)
  if (has(watcherSecret)) return { connected: true, via: "watcher", missing: [] }
  if (feed.status === "adapter") {
    const missing = feed.envVars.filter((v) => !has(v))
    if (missing.length === 0) return { connected: true, via: "adapter", missing: [] }
    return { connected: false, via: null, missing: [...missing, `or ${watcherSecret} for a watcher`] }
  }
  return { connected: false, via: null, missing: [watcherSecret] }
}
