import { NextResponse } from "next/server"
import { CRAWL_INTAKE_SECRET_ENV, parseCrawlBatch, verifyCrawlSignature } from "@/lib/recruitment/crawl-intake-shared"
import { crawlWriteBlock, loadSeenIndex, recordCrawlBatch } from "@/lib/recruitment/loopback-store"

export const runtime = "nodejs"

/**
 * Signed intake for Muse's Monday crawls (barbers 09:30, training 10:00, apprenticeships 11:00 Europe/London).
 * Headers: x-crawl-timestamp (unix seconds), x-crawl-signature (sha256=HMAC(secret, `${ts}.${body}`)).
 * Body: { submissionId, crawl, crawledAt, items: [{ seenId, sourceUrl, name, handle?, shop?, location?, candidateType? }] }.
 * Deduped by submission, seen.json ID, source URL and handle. Accepted rows join the pipeline at Connected; nothing is sent.
 */
export async function POST(req: Request) {
  const rawBody = await req.text()
  const fail = verifyCrawlSignature({
    timestamp: req.headers.get("x-crawl-timestamp"),
    signature: req.headers.get("x-crawl-signature"),
    rawBody,
    secret: process.env[CRAWL_INTAKE_SECRET_ENV],
    nowMs: Date.now(),
  })
  if (fail) return NextResponse.json({ error: fail.reason }, { status: fail.status })

  const block = await crawlWriteBlock()
  if (block) return NextResponse.json({ error: block }, { status: 503 })

  const parsed = parseCrawlBatch(rawBody, await loadSeenIndex())
  if (!parsed.ok) return NextResponse.json({ error: parsed.reason }, { status: parsed.status })

  const res = await recordCrawlBatch(parsed, rawBody)
  return NextResponse.json({
    submissionId: parsed.submissionId,
    crawl: parsed.crawl,
    week: parsed.week,
    accepted: res.inserted,
    duplicates: parsed.duplicates.length + res.skipped,
    missingFields: parsed.accepted.filter((a) => a.missing.length).map((a) => ({ seenId: a.seenId, missing: a.missing })),
  })
}
