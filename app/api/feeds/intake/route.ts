import { NextResponse } from "next/server"
import { authFailure, parseBatch } from "@/lib/feeds/intake-shared"
import { intakeSecretEnv, type FeedId } from "@/lib/feeds/registry-shared"
import { feedWriteBlock } from "@/lib/feeds/schema"
import { ingest } from "@/lib/feeds/store"

export const runtime = "nodejs"

/**
 * Signed, per-source intake for external watchers.
 * Headers: x-feed-source, x-feed-timestamp (unix seconds), x-feed-signature (sha256=HMAC(secret, `${ts}.${body}`)).
 * Body: { watcher, items: [{ kind, metric, externalId, version?, dimension?, value, asOf }] }.
 * Each source has its own secret, so a watcher can only write its own source. Idempotent per item.
 */
export async function POST(req: Request) {
  const rawBody = await req.text()
  const source = req.headers.get("x-feed-source")
  const nowMs = Date.now()
  const secret = source ? process.env[intakeSecretEnv(source as FeedId)] : undefined
  const fail = authFailure({ source, timestamp: req.headers.get("x-feed-timestamp"), signature: req.headers.get("x-feed-signature"), rawBody, secret, nowMs })
  if (fail) return NextResponse.json({ error: fail.reason }, { status: fail.status })

  const block = await feedWriteBlock()
  if (block) return NextResponse.json({ error: block }, { status: 503 })

  const parsed = parseBatch(rawBody, source as FeedId, nowMs)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status })

  const res = await ingest(parsed.source, `watcher:${parsed.watcher}`, parsed.items, parsed.bodyHash)
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 503 })
  return NextResponse.json({
    accepted: res.outcomes.filter((o) => !o.duplicate && o.state === "processed").length,
    duplicates: res.outcomes.filter((o) => o.duplicate).length,
    failed: res.outcomes.filter((o) => o.state === "failed" || o.state === "dead-letter").length,
    rejected: parsed.rejected,
    items: res.outcomes.map((o) => ({ queueId: o.queueId, state: o.state, duplicate: o.duplicate })),
  })
}
