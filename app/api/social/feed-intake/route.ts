import { NextResponse } from "next/server"
import { CRAWL_INTAKE_SECRET_ENV, handleSocialIntake } from "@/lib/social/intake-shared"
import { pgSocialStore } from "@/lib/social/store"

export const runtime = "nodejs"

const MAX_BODY_BYTES = 2_000_000

/**
 * Signed intake for the daily LTZ social feed snapshot (Instagram/Threads
 * accounts, Facebook pages, the Google replication loop and Google reviews).
 * Headers: x-crawl-timestamp (unix seconds), x-crawl-signature
 * (sha256=HMAC(CRAWL_INTAKE_SECRET, `${ts}.${body}`)), Content-Type: application/json.
 * Body: the daily snapshot as the crawl produces it. One snapshot per date:
 * a re-send for a date already held returns result "duplicate" and changes nothing.
 */
export async function POST(req: Request) {
  const rawBody = await req.text()
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES)
    return NextResponse.json({ error: "Snapshot too large." }, { status: 413 })
  const res = await handleSocialIntake({
    rawBody,
    timestamp: req.headers.get("x-crawl-timestamp"),
    signature: req.headers.get("x-crawl-signature"),
    contentType: req.headers.get("content-type"),
    secret: process.env[CRAWL_INTAKE_SECRET_ENV],
    nowMs: Date.now(),
    store: pgSocialStore,
  })
  return NextResponse.json(res.body, { status: res.status })
}
