import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import type { PlaceBreachInput } from "@/lib/breach-shared"
import { BREACH_TYPE_LABEL, type BreachType } from "@/lib/breach-routes-shared"

/**
 * Two-step breach confirmation.
 *
 * Step 1 (approve) validates the form and returns a signed approval. It writes
 * nothing except an audit row. Step 2 (final warning) is a separate submit that
 * must carry that approval plus an explicit "confirm" decision; only then are
 * the breach, its notice and its route created. Cancel at step 2 creates
 * nothing beyond an audit row.
 */

export const FINAL_WARNING_QUESTION = "Are you sure you wish to initiate contract breach & termination?"
export const APPROVAL_TTL_MS = 15 * 60 * 1000
export const FINAL_CONFIRM_FIELD = "finalDecision"
export const FINAL_CONFIRM_VALUE = "confirm-breach"
export const APPROVAL_AUDIT_ENTITY = "breach-approval"

export type BreachApproval = {
  v: 1
  nonce: string
  barberId: number
  personName: string
  breachType: BreachType
  value: PlaceBreachInput
  bankEvidence: string | null
  approvedBy: { id: string; name: string }
  approvedAt: string
  expiresAt: string
}

export function newApproval(input: Omit<BreachApproval, "v" | "nonce" | "approvedAt" | "expiresAt">, now: Date): BreachApproval {
  return {
    v: 1,
    nonce: randomUUID(),
    ...input,
    approvedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS).toISOString(),
  }
}

const sign = (body: string, secret: string) => createHmac("sha256", secret).update(`breach-approval:${body}`).digest("base64url")

export function encodeApproval(a: BreachApproval, secret: string): string {
  if (!secret) throw new Error("No signing secret")
  const body = Buffer.from(JSON.stringify(a)).toString("base64url")
  return `${body}.${sign(body, secret)}`
}

export function decodeApproval(token: unknown, secret: string): { ok: true; approval: BreachApproval } | { ok: false; error: string } {
  if (!secret) return { ok: false, error: "Breach confirmation is not configured." }
  if (typeof token !== "string" || !token.includes(".")) return { ok: false, error: "Start again from step 1 — no approval was found." }
  const [body, sig] = token.split(".")
  const want = Buffer.from(sign(body, secret))
  const got = Buffer.from(sig ?? "")
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, error: "This approval is not valid. Start again from step 1." }
  try {
    const a = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as BreachApproval
    if (a.v !== 1 || !a.nonce || !Number.isInteger(a.barberId)) return { ok: false, error: "This approval is not valid. Start again from step 1." }
    return { ok: true, approval: a }
  } catch {
    return { ok: false, error: "This approval is not valid. Start again from step 1." }
  }
}

/** The exact wording the confirmer sees at step 2. */
export function finalWarningText(a: Pick<BreachApproval, "personName" | "breachType">): { question: string; detail: string } {
  const consequence =
    a.breachType === "fraud"
      ? "This records the breach notice and builds the police / Action Fraud report pack route with actions for Luke + Cosmin."
      : "This records the breach notice and builds the termination route (final pay + P45 request, or termination notice + statement of monies) with the 7-day demand and actions for Luke + Cosmin."
  return {
    question: FINAL_WARNING_QUESTION,
    detail: `${a.personName} — ${BREACH_TYPE_LABEL[a.breachType]}. ${consequence} Nothing is emailed, sent or submitted.`,
  }
}

export type Step2Decision =
  | { kind: "proceed"; approval: BreachApproval }
  | { kind: "cancel"; approval: BreachApproval }
  | { kind: "reject"; error: string }

/**
 * Decide what step 2 may do. Only an explicit "confirm-breach" decision on a
 * valid, unexpired, unused approval proceeds; anything else creates nothing.
 */
export function decideStep2(input: {
  token: unknown
  decision: unknown
  secret: string
  now: Date
  actorId: string
  alreadyUsed: (nonce: string) => boolean
}): Step2Decision {
  const decoded = decodeApproval(input.token, input.secret)
  if (!decoded.ok) return { kind: "reject", error: decoded.error }
  const a = decoded.approval
  if (input.alreadyUsed(a.nonce)) return { kind: "reject", error: "This approval has already been used. Start again from step 1." }
  if (input.decision === "cancel") return { kind: "cancel", approval: a }
  if (input.decision !== FINAL_CONFIRM_VALUE) return { kind: "reject", error: "Confirm or cancel the final warning." }
  if (new Date(a.expiresAt).getTime() < input.now.getTime()) return { kind: "reject", error: "This approval has expired. Start again from step 1." }
  return { kind: "proceed", approval: a }
}
