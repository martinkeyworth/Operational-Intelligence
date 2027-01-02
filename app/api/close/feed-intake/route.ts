import { NextResponse } from "next/server"
import { CRAWL_INTAKE_SECRET_ENV, handleCloseFeedIntake } from "@/lib/close-feeds-shared"
import { pgCloseFeedStore } from "@/lib/close-feeds"

export const runtime = "nodejs"

const MAX_BODY_BYTES = 10_000

/**
 * Signed intake for the weekly close source figures (Academy + Training).
 * Headers: x-crawl-timestamp (unix seconds), x-crawl-signature
 * (sha256=HMAC(CRAWL_INTAKE_SECRET, `${ts}.${body}`)), Content-Type: application/json.
 * Body: { weekEnding: "YYYY-MM-DD" (Saturday), academyVleApprentices, trainingLearners }
 * (whole numbers, 0 allowed). A field the line owner already completed by hand is kept.
 */
export async function POST(req: Request) {
  const rawBody = await req.text()
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES)
    return NextResponse.json({ error: "Body too large." }, { status: 413 })
  const res = await handleCloseFeedIntake({
    rawBody,
    timestamp: req.headers.get("x-crawl-timestamp"),
    signature: req.headers.get("x-crawl-signature"),
    contentType: req.headers.get("content-type"),
    secret: process.env[CRAWL_INTAKE_SECRET_ENV],
    nowMs: Date.now(),
    store: pgCloseFeedStore,
  })
  return NextResponse.json(res.body, { status: res.status })
}
