// Signed, source-scoped intake for the RAID loop. Same HMAC scheme, clock-skew window and
// constant-time check as the Stage 11 feed intake. Pure (node:crypto only), tested.

import { timingSafeEqual } from "node:crypto"
import { MAX_BODY_BYTES, MAX_CLOCK_SKEW_S, signBody } from "../feeds/intake-shared"
import { LOOP_SOURCES, isLoopSource, type LoopScope, type LoopSource } from "./loop-shared"

export { signBody }

export type LoopAuthInput = {
  source: string | null
  timestamp: string | null
  signature: string | null
  rawBody: string
  secret: string | undefined
  nowMs: number
}

export type LoopRequest = { source: LoopSource; scope: LoopScope; body: Record<string, unknown> }

export function loopAuthFailure(a: LoopAuthInput): { status: 401; reason: string } | null {
  if (!isLoopSource(a.source)) return { status: 401, reason: "Unknown or missing source." }
  if (!a.secret) return { status: 401, reason: "Intake is not enabled for this source." }
  if (!a.timestamp || !/^\d{9,11}$/.test(a.timestamp)) return { status: 401, reason: "Missing or invalid timestamp." }
  if (Math.abs(a.nowMs / 1000 - Number(a.timestamp)) > MAX_CLOCK_SKEW_S) return { status: 401, reason: "Timestamp outside the allowed window." }
  if (!a.signature) return { status: 401, reason: "Missing signature." }
  const expected = Buffer.from(signBody(a.secret, a.timestamp, a.rawBody))
  const given = Buffer.from(a.signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { status: 401, reason: "Bad signature." }
  return null
}

const ACTION_SCOPE: Record<string, LoopScope> = { "generate-pack": "pack", "submit-minutes": "minutes" }

/** After auth: the body must name the signed source and an action that source is scoped for. */
export function parseLoopRequest(rawBody: string, source: LoopSource): { ok: true; value: LoopRequest } | { ok: false; status: 400 | 403 | 413; error: string } {
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) return { ok: false, status: 413, error: "Payload too large." }
  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return { ok: false, status: 400, error: "Body must be JSON." }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, status: 400, error: "Body must be an object." }
  const b = body as Record<string, unknown>
  if (b.source !== source) return { ok: false, status: 400, error: "Body source must match the signed source." }
  const scope = ACTION_SCOPE[String(b.action)]
  if (!scope) return { ok: false, status: 400, error: "action must be generate-pack or submit-minutes." }
  if (!LOOP_SOURCES[source].scopes.includes(scope)) return { ok: false, status: 403, error: `${LOOP_SOURCES[source].label} is not allowed to ${b.action}.` }
  return { ok: true, value: { source, scope, body: b } }
}
