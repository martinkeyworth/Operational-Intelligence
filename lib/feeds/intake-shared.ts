// Stage 11 intake rules. Pure (node:crypto only), tested. No database, no env.

import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { feedById, INTAKE_SOURCES, type FeedId } from "./registry-shared"

export const MAX_BODY_BYTES = 256 * 1024
export const MAX_ITEMS = 500
export const MAX_CLOCK_SKEW_S = 300
export const MAX_ATTEMPTS = 5

// ---- authentication -------------------------------------------------------

/** Signature = hex HMAC-SHA256(secret, `${timestamp}.${rawBody}`), sent as "sha256=<hex>". */
export function signBody(secret: string, timestamp: string, rawBody: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`
}

export type AuthInput = {
  source: string | null
  timestamp: string | null
  signature: string | null
  rawBody: string
  /** Secret for the claimed source, or undefined when that source has none configured. */
  secret: string | undefined
  nowMs: number
}

/** Constant-time check. Returns a reason (never echoing secrets) or null when authentic. */
export function authFailure(a: AuthInput): { status: 401 | 400; reason: string } | null {
  if (!a.source || !INTAKE_SOURCES.includes(a.source as FeedId)) return { status: 401, reason: "Unknown or missing source." }
  if (!a.secret) return { status: 401, reason: "Intake is not enabled for this source." }
  if (!a.timestamp || !/^\d{9,11}$/.test(a.timestamp)) return { status: 401, reason: "Missing or invalid timestamp." }
  const skew = Math.abs(a.nowMs / 1000 - Number(a.timestamp))
  if (skew > MAX_CLOCK_SKEW_S) return { status: 401, reason: "Timestamp outside the allowed window." }
  if (!a.signature) return { status: 401, reason: "Missing signature." }
  const expected = Buffer.from(signBody(a.secret, a.timestamp, a.rawBody))
  const given = Buffer.from(a.signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { status: 401, reason: "Bad signature." }
  return null
}

// ---- payload validation + minimisation ------------------------------------

export type IntakeItem = {
  kind: "metric" | "event"
  metric: string
  externalId: string
  version: string | null
  dimension: string
  value: number
  asOf: string
}

export type NormalisedItem = IntakeItem & { contentHash: string; dedupeKey: string }

const DIM_RE = /^[a-z0-9:_-]{1,64}$/
const ID_RE = /^[\x21-\x7e]{1,200}$/

/** Keep only allowlisted fields; anything else (names, review text, emails) is dropped and never stored. */
function pickItem(raw: unknown): Partial<IntakeItem> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  return {
    kind: r.kind as IntakeItem["kind"],
    metric: r.metric as string,
    externalId: r.externalId as string,
    version: (r.version ?? null) as string | null,
    dimension: (r.dimension ?? "all") as string,
    value: r.kind === "event" && r.value === undefined ? 1 : (r.value as number),
    asOf: r.asOf as string,
  }
}

export function itemError(item: Partial<IntakeItem>, source: FeedId, nowMs: number): string | null {
  const feed = feedById(source)
  if (item.kind !== "metric" && item.kind !== "event") return "kind must be 'metric' or 'event'"
  if (typeof item.metric !== "string" || !feed?.metrics.includes(item.metric)) return `metric not allowed for ${source}`
  if (typeof item.externalId !== "string" || !ID_RE.test(item.externalId)) return "externalId must be 1-200 printable characters"
  if (item.version !== null && (typeof item.version !== "string" || item.version.length > 100)) return "version must be a string up to 100 characters"
  if (typeof item.dimension !== "string" || !DIM_RE.test(item.dimension)) return "dimension must match [a-z0-9:_-]{1,64}"
  if (typeof item.value !== "number" || !Number.isFinite(item.value) || Math.abs(item.value) > 1e12) return "value must be a finite number"
  if (item.kind === "event" && item.value !== 1) return "event value must be 1"
  const t = typeof item.asOf === "string" ? Date.parse(item.asOf) : NaN
  if (!Number.isFinite(t)) return "asOf must be an ISO date-time"
  if (t > nowMs + MAX_CLOCK_SKEW_S * 1000) return "asOf is in the future"
  return null
}

const canonical = (i: IntakeItem) =>
  JSON.stringify([i.kind, i.metric, i.externalId, i.version, i.dimension, i.value, new Date(i.asOf).toISOString()])

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex")

/** Unique per source + external ID + (version, else content hash). Replays collapse to one key. */
export function dedupeKey(source: FeedId, item: IntakeItem): { contentHash: string; dedupeKey: string } {
  const contentHash = sha256(canonical(item))
  return { contentHash, dedupeKey: `${source}|${item.externalId}|${item.version ?? contentHash}` }
}

export type ParsedBatch =
  | { ok: true; source: FeedId; watcher: string; items: NormalisedItem[]; rejected: { index: number; error: string }[]; bodyHash: string }
  | { ok: false; status: 400 | 413; error: string }

export function parseBatch(rawBody: string, authedSource: FeedId, nowMs: number): ParsedBatch {
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) return { ok: false, status: 413, error: "Payload too large." }
  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return { ok: false, status: 400, error: "Body must be JSON." }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, status: 400, error: "Body must be an object." }
  const b = body as Record<string, unknown>
  if (b.source !== authedSource) return { ok: false, status: 400, error: "Body source must match the signed source." }
  const watcher = typeof b.watcher === "string" && /^[\w.-]{1,64}$/.test(b.watcher) ? b.watcher : null
  if (!watcher) return { ok: false, status: 400, error: "watcher must be an identifier up to 64 characters." }
  if (!Array.isArray(b.items) || b.items.length === 0) return { ok: false, status: 400, error: "items must be a non-empty array." }
  if (b.items.length > MAX_ITEMS) return { ok: false, status: 413, error: `At most ${MAX_ITEMS} items per request.` }

  const items: NormalisedItem[] = []
  const rejected: { index: number; error: string }[] = []
  const seen = new Set<string>()
  b.items.forEach((raw, index) => {
    const picked = pickItem(raw)
    const err = picked ? itemError(picked, authedSource, nowMs) : "item must be an object"
    if (err || !picked) return void rejected.push({ index, error: err ?? "invalid" })
    const item = { ...(picked as IntakeItem), asOf: new Date(picked.asOf as string).toISOString() }
    const keys = dedupeKey(authedSource, item)
    if (seen.has(keys.dedupeKey)) return
    seen.add(keys.dedupeKey)
    items.push({ ...item, ...keys })
  })
  return { ok: true, source: authedSource, watcher, items, rejected, bodyHash: sha256(rawBody) }
}

// ---- queue ----------------------------------------------------------------

export type QueueState = "received" | "queued" | "processing" | "processed" | "failed" | "dead-letter"
export const QUEUE_STATES: QueueState[] = ["received", "queued", "processing", "processed", "failed", "dead-letter"]

const ALLOWED: Record<QueueState, QueueState[]> = {
  received: ["queued", "processing"],
  queued: ["processing"],
  processing: ["processed", "failed", "dead-letter"],
  failed: ["queued", "processing", "dead-letter"],
  "dead-letter": ["queued"],
  processed: [],
}

export function canTransition(from: QueueState, to: QueueState): boolean {
  return ALLOWED[from].includes(to)
}

/** Exponential backoff: 1, 2, 4, 8 minutes ... capped at 6 hours. */
export function backoffMs(attempts: number): number {
  return Math.min(60_000 * 2 ** Math.max(0, attempts - 1), 6 * 60 * 60_000)
}

/** After a processing failure: retry later, or dead-letter once attempts are used up. */
export function afterFailure(attempts: number, nowMs: number): { state: "failed" | "dead-letter"; nextAttemptAt: string | null } {
  if (attempts >= MAX_ATTEMPTS) return { state: "dead-letter", nextAttemptAt: null }
  return { state: "failed", nextAttemptAt: new Date(nowMs + backoffMs(attempts)).toISOString() }
}

export function dueForRetry(item: { state: QueueState; nextAttemptAt: string | null }, nowMs: number): boolean {
  return item.state === "failed" && !!item.nextAttemptAt && Date.parse(item.nextAttemptAt) <= nowMs
}

/** Replay is only offered for failed or dead-lettered items; processed items are never re-run. */
export function replayBlock(state: QueueState): string | null {
  if (state === "failed" || state === "dead-letter") return null
  return state === "processed" ? "Already processed; replaying would not change anything." : "Item is still in flight."
}

// ---- ordering --------------------------------------------------------------

export type Snapshot = { id: number | string; asOf: string; receivedAt: string }

/** Newest as-of wins; ties go to the later receipt. An older snapshot arriving late never becomes current. */
export function newer(a: Snapshot, b: Snapshot): boolean {
  const d = Date.parse(a.asOf) - Date.parse(b.asOf)
  return d !== 0 ? d > 0 : Date.parse(a.receivedAt) > Date.parse(b.receivedAt)
}

export function latestOf<T extends Snapshot>(rows: readonly T[]): T | null {
  let best: T | null = null
  for (const r of rows) if (!best || newer(r, best)) best = r
  return best
}

/** Whether an incoming snapshot should replace the stored latest one for the same metric and dimension. */
export function shouldReplaceLatest(existing: { asOf: string } | null, incoming: { asOf: string }): boolean {
  return !existing || Date.parse(incoming.asOf) > Date.parse(existing.asOf)
}
