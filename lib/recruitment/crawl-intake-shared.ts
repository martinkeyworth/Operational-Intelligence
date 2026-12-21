// Crawl intake design: Muse weekly crawl results (seen.json) -> pipeline candidates.
// Pure. Reuses the feeds HMAC scheme (signBody: sha256=HMAC(secret, `${ts}.${body}`))
// and clock-skew window. Not wired to a route in this preview and no secret is set.

import { timingSafeEqual } from "node:crypto"
import { MAX_BODY_BYTES, MAX_CLOCK_SKEW_S, signBody } from "@/lib/feeds/intake-shared"
import { isCandidateType, type CandidateType } from "./pipeline-shared"
import { CRAWL_KINDS, londonDateOf, weekCommencing, type CrawlKind, type LoopbackCandidate } from "./loopback-shared"

export const CRAWL_INTAKE_SECRET_ENV = "CRAWL_INTAKE_SECRET"
export const MAX_CRAWL_ITEMS = 200

export function verifyCrawlSignature(a: {
  timestamp: string | null
  signature: string | null
  rawBody: string
  secret: string | undefined
  nowMs: number
}): { status: 401 | 503; reason: string } | null {
  if (!a.secret) return { status: 503, reason: "Crawl intake is not enabled." }
  if (!a.timestamp || !/^\d{9,11}$/.test(a.timestamp)) return { status: 401, reason: "Missing or invalid timestamp." }
  if (Math.abs(a.nowMs / 1000 - Number(a.timestamp)) > MAX_CLOCK_SKEW_S)
    return { status: 401, reason: "Timestamp outside the allowed window." }
  if (!a.signature) return { status: 401, reason: "Missing signature." }
  const expected = Buffer.from(signBody(a.secret, a.timestamp, a.rawBody))
  const given = Buffer.from(a.signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { status: 401, reason: "Bad signature." }
  return null
}

/** Normalised source URL: lower-case host, no query/fragment, no trailing slash. */
export function normaliseSourceUrl(raw: string): string | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== "https:" && u.protocol !== "http:") return null
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, "")}`
  } catch {
    return null
  }
}

export type CrawlItem = {
  seenId: string
  sourceUrl: string
  name: string
  handle?: string | null
  shop?: string | null
  location?: string | null
  candidateType?: string | null
}

export type CrawlIntakeRow = {
  seenId: string
  sourceUrl: string
  name: string
  handle: string | null
  shop: string | null
  location: string | null
  candidateType: CandidateType | null
  missing: string[]
}

export type CrawlBatchResult =
  | { ok: false; status: 400 | 409 | 413; reason: string }
  | {
      ok: true
      submissionId: string
      crawl: CrawlKind
      crawledAt: string
      week: string
      accepted: CrawlIntakeRow[]
      duplicates: { seenId: string; reason: string }[]
    }

export type SeenIndex = {
  submissionIds: Set<string>
  seenIds: Set<string>
  sourceUrls: Set<string>
  /** Lower-cased handles already in the pipeline (optional so older callers still compile). */
  handles?: Set<string>
}

/** Parse a signed batch (call verifyCrawlSignature first). Dedupes by seen.json ID and normalised source URL. */
export function parseCrawlBatch(rawBody: string, seen: SeenIndex): CrawlBatchResult {
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) return { ok: false, status: 413, reason: "Body too large." }
  let body: { submissionId?: unknown; crawl?: unknown; crawledAt?: unknown; items?: unknown }
  try {
    body = JSON.parse(rawBody)
  } catch {
    return { ok: false, status: 400, reason: "Body is not JSON." }
  }
  const submissionId = typeof body.submissionId === "string" ? body.submissionId.trim() : ""
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(submissionId)) return { ok: false, status: 400, reason: "Missing or invalid submissionId." }
  if (seen.submissionIds.has(submissionId)) return { ok: false, status: 409, reason: "Duplicate submission." }
  if (typeof body.crawl !== "string" || !(CRAWL_KINDS as readonly string[]).includes(body.crawl))
    return { ok: false, status: 400, reason: "Unknown crawl." }
  const crawledAt = typeof body.crawledAt === "string" && !Number.isNaN(Date.parse(body.crawledAt)) ? body.crawledAt : null
  if (!crawledAt) return { ok: false, status: 400, reason: "Missing or invalid crawledAt." }
  if (!Array.isArray(body.items) || body.items.length > MAX_CRAWL_ITEMS)
    return { ok: false, status: 400, reason: `items must be an array of at most ${MAX_CRAWL_ITEMS}.` }

  const seenIds = new Set(seen.seenIds)
  const urls = new Set(seen.sourceUrls)
  const handles = new Set(seen.handles ?? [])
  const accepted: CrawlIntakeRow[] = []
  const duplicates: { seenId: string; reason: string }[] = []
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null)

  for (const raw of body.items as Partial<CrawlItem>[]) {
    const seenId = str(raw?.seenId)
    const name = str(raw?.name)
    const url = typeof raw?.sourceUrl === "string" ? normaliseSourceUrl(raw.sourceUrl) : null
    if (!seenId || !name || !url) return { ok: false, status: 400, reason: "Each item needs seenId, name and an http(s) sourceUrl." }
    if (seenIds.has(seenId)) {
      duplicates.push({ seenId, reason: "seen.json ID already recorded" })
      continue
    }
    if (urls.has(url)) {
      duplicates.push({ seenId, reason: "source URL already recorded" })
      continue
    }
    const handleKey = str(raw.handle)?.toLowerCase() ?? null
    if (handleKey && handles.has(handleKey)) {
      duplicates.push({ seenId, reason: "handle already in the pipeline" })
      continue
    }
    seenIds.add(seenId)
    urls.add(url)
    if (handleKey) handles.add(handleKey)
    const type = isCandidateType(raw.candidateType) ? raw.candidateType : null
    const row: CrawlIntakeRow = {
      seenId,
      sourceUrl: url,
      name,
      handle: str(raw.handle),
      shop: str(raw.shop),
      location: str(raw.location),
      candidateType: type,
      missing: [],
    }
    if (!row.handle) row.missing.push("handle")
    if (!row.location) row.missing.push("location")
    if (!type) row.missing.push("candidate type")
    accepted.push(row)
  }

  const crawledOn = londonDateOf(crawledAt)
  return {
    ok: true,
    submissionId,
    crawl: body.crawl as CrawlKind,
    crawledAt,
    week: weekCommencing(crawledOn),
    accepted,
    duplicates,
  }
}

/** Accepted rows become Connected candidates; nothing is sent and no owner is chosen beyond the type route. */
export function intakeToCandidates(r: Extract<CrawlBatchResult, { ok: true }>): LoopbackCandidate[] {
  const on = londonDateOf(r.crawledAt)
  return r.accepted.map((row) => ({
    id: `crawl:${row.seenId}`,
    name: row.name,
    candidateType: row.candidateType,
    stage: "Connected",
    createdOn: on,
    sourceCrawl: r.crawl,
    crawlRunAt: r.crawledAt,
    sourceRef: row.seenId,
    onboardingLoadedOn: null,
    startDate: null,
    previewSeed: false,
  }))
}
