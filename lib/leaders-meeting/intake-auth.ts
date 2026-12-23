import "server-only"
import { NextResponse } from "next/server"
import { loopAuthFailure } from "@/lib/raid/loop-intake-shared"
import { MAX_BODY_BYTES } from "@/lib/feeds/intake-shared"

type SourceMap = Record<string, { label: string; env: string }>

/**
 * Signed Muse request: headers x-raid-source, x-raid-timestamp (unix s) and
 * x-raid-signature = HMAC of "<timestamp>.<body>" with that source's secret.
 * The body must be JSON and name the same `source`.
 */
export async function authMuse<S extends string>(
  req: Request,
  allowed: SourceMap,
): Promise<{ ok: true; source: S; label: string; body: Record<string, unknown> } | { ok: false; res: NextResponse }> {
  const rawBody = await req.text()
  const source = req.headers.get("x-raid-source")
  const entry = source && Object.hasOwn(allowed, source) ? allowed[source] : null
  if (!entry) return { ok: false, res: NextResponse.json({ ok: false, error: "This source can't use this endpoint." }, { status: 401 }) }
  const fail = loopAuthFailure({
    source,
    timestamp: req.headers.get("x-raid-timestamp"),
    signature: req.headers.get("x-raid-signature"),
    rawBody,
    secret: process.env[entry.env],
    nowMs: Date.now(),
  })
  if (fail) return { ok: false, res: NextResponse.json({ ok: false, error: fail.reason }, { status: fail.status }) }
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) return { ok: false, res: NextResponse.json({ ok: false, error: "Payload too large." }, { status: 413 }) }
  let body: unknown
  try {
    body = JSON.parse(rawBody || "{}")
  } catch {
    return { ok: false, res: NextResponse.json({ ok: false, error: "Body must be JSON." }, { status: 400 }) }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, res: NextResponse.json({ ok: false, error: "Body must be an object." }, { status: 400 }) }
  const b = body as Record<string, unknown>
  if (b.source !== source) return { ok: false, res: NextResponse.json({ ok: false, error: "Body source must match the signed source." }, { status: 400 }) }
  return { ok: true, source: source as S, label: entry.label, body: b }
}
