import { createHash } from "node:crypto"
import { NextResponse } from "next/server"
import {
  BOOKSY_FEED_MAX_BODY_BYTES,
  CRAWL_INTAKE_SECRET_ENV,
  handleBooksyFeedIntake,
  type BooksyFeedStore,
} from "@/lib/booksy/feed-intake-shared"
import { booksyImportWriteBlock, loadSiteBarbers, recordFeedDelivery, saveImport } from "@/lib/booksy/import"

export const runtime = "nodejs"

const pgBooksyFeedStore: BooksyFeedStore = {
  writeBlock: booksyImportWriteBlock,
  siteBarbers: loadSiteBarbers,
  save: saveImport,
  recordDelivery: recordFeedDelivery,
}

/**
 * Signed intake for the weekly automatic Booksy pull. One "Appointments by staff
 * member" export per shop per week, plus per-staff Staff Occupancy %.
 * Headers: x-crawl-timestamp (unix seconds), x-crawl-signature
 * (sha256=HMAC(CRAWL_INTAKE_SECRET, `${ts}.${body}`)), Content-Type: application/json.
 * Creates the same UNCONFIRMED import rows as the manual upload; a re-send for a
 * shop + week already imported returns result "duplicate" and changes nothing.
 */
export async function POST(req: Request) {
  const rawBody = await req.text()
  if (Buffer.byteLength(rawBody, "utf8") > BOOKSY_FEED_MAX_BODY_BYTES)
    return NextResponse.json({ error: "Body too large." }, { status: 413 })
  const res = await handleBooksyFeedIntake({
    rawBody,
    timestamp: req.headers.get("x-crawl-timestamp"),
    signature: req.headers.get("x-crawl-signature"),
    contentType: req.headers.get("content-type"),
    secret: process.env[CRAWL_INTAKE_SECRET_ENV],
    nowMs: Date.now(),
    bodySha256: createHash("sha256").update(rawBody).digest("hex"),
    store: pgBooksyFeedStore,
  })
  return NextResponse.json(res.body, { status: res.status })
}
