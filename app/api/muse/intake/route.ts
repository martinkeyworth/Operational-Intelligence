import { NextResponse } from "next/server"
import { MAX_BODY_BYTES } from "@/lib/muse/intake-shared"
import { handleApiSubmission } from "@/lib/muse/intake-handler-shared"
import { intakeDeps } from "@/lib/muse/intake-server"

export const dynamic = "force-dynamic"

// Muse submissions. Headers: Authorization: Bearer <single-use intake token>,
// x-muse-timestamp (unix s), x-muse-idempotency-key, x-muse-signature
// (hex HMAC-SHA256 of "<timestamp>.<idempotencyKey>.<rawBody>" keyed with the token).
// A valid submission only ever becomes a draft pending leadership approval.
// Never log the token, the signature or the body.
export async function POST(req: Request) {
  const declared = Number(req.headers.get("content-length") ?? "0")
  if (declared > MAX_BODY_BYTES) return NextResponse.json({ ok: false, code: "too-large", message: "Payload too large." }, { status: 413 })
  const rawBody = await req.text()
  const clientKey = (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim().slice(0, 64)
  const r = await handleApiSubmission(
    { header: (n) => req.headers.get(n), rawBody, clientKey, nowMs: Date.now() },
    await intakeDeps(),
  )
  const body = r.ok
    ? { ok: true, draftId: r.draftId, duplicate: r.duplicate, status: "pending-approval" }
    : { ok: false, code: r.code, message: r.message, ...(r.errors ? { errors: r.errors } : {}) }
  return NextResponse.json(body, { status: r.status, headers: { "cache-control": "no-store" } })
}
