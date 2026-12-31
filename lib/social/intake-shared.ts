// Daily social feed intake. Pure handler shared by the route and the tests.
// Auth = the crawl intake HMAC (x-crawl-timestamp + x-crawl-signature,
// sha256=HMAC(CRAWL_INTAKE_SECRET, `${ts}.${body}`)), same as the recruitment
// crawl intake. Append-only per day: a re-send for a date already held is
// skipped, never overwritten.

import { CRAWL_INTAKE_SECRET_ENV, verifyCrawlSignature } from "@/lib/recruitment/crawl-intake-shared"
import { parseSocialSnapshot, type SocialDayRow } from "./feed-shared"

export { CRAWL_INTAKE_SECRET_ENV }

export type SocialIntakeStore = {
  /** Reason writes are blocked (preview, schema not applied), or null. */
  writeBlock(): Promise<string | null>
  /** Insert the day if new. `duplicate` when that date is already held (nothing changed). */
  record(input: { date: string; rows: SocialDayRow[]; snapshot: Record<string, unknown>; rawBody: string }): Promise<{
    duplicate: boolean
    snapshotId: number | null
  }>
}

export type SocialIntakeResult = { status: number; body: Record<string, unknown> }

export async function handleSocialIntake(a: {
  rawBody: string
  timestamp: string | null
  signature: string | null
  contentType: string | null
  secret: string | undefined
  nowMs: number
  store: SocialIntakeStore
}): Promise<SocialIntakeResult> {
  const fail = verifyCrawlSignature({
    timestamp: a.timestamp,
    signature: a.signature,
    rawBody: a.rawBody,
    secret: a.secret,
    nowMs: a.nowMs,
  })
  if (fail) return { status: fail.status, body: { error: fail.reason } }
  if (!a.contentType || !a.contentType.toLowerCase().startsWith("application/json"))
    return { status: 415, body: { error: "Content-Type must be application/json." } }

  const block = await a.store.writeBlock()
  if (block) return { status: 503, body: { error: block } }

  const parsed = parseSocialSnapshot(a.rawBody)
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.reason } }

  const res = await a.store.record({ date: parsed.date, rows: parsed.rows, snapshot: parsed.snapshot, rawBody: a.rawBody })
  if (res.duplicate)
    return {
      status: 200,
      body: { date: parsed.date, result: "duplicate", skipped: true, detail: "A snapshot for this date is already held. Nothing was changed." },
    }
  return {
    status: 201,
    body: {
      date: parsed.date,
      result: "stored",
      snapshotId: res.snapshotId,
      rows: parsed.rows.length,
      byKind: parsed.rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.kind]: (m[r.kind] ?? 0) + 1 }), {}),
    },
  }
}

/** In-memory store with the same first-write-wins rule as the database (tests, previews). */
export function memorySocialStore(block: string | null = null) {
  const days = new Map<string, { id: number; rows: SocialDayRow[]; snapshot: Record<string, unknown>; rawBody: string }>()
  let next = 1
  const store: SocialIntakeStore & { days: typeof days } = {
    days,
    async writeBlock() {
      return block
    },
    async record(input) {
      if (days.has(input.date)) return { duplicate: true, snapshotId: days.get(input.date)!.id }
      const id = next++
      days.set(input.date, { id, rows: input.rows, snapshot: input.snapshot, rawBody: input.rawBody })
      return { duplicate: false, snapshotId: id }
    },
  }
  return store
}
