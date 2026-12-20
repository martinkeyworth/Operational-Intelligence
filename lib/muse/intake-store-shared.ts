import type { IntakeRole, IntakeTokenRecord, Submission, SubmissionType } from "@/lib/muse/intake-shared"
import type { ProposedAction } from "@/lib/muse/narrative-shared"

export type AuditKind =
  | "export"
  | "token-created"
  | "token-revoked"
  | "token-auto-revoked"
  | "submission-received"
  | "submission-rejected"
  | "draft-created"
  | "approved"
  | "rejected"

/** Codes and ids only: never tokens, secrets, raw bodies or free text. */
export type AuditEvent = { id: number; at: string; kind: AuditKind; actor: string; ref: string | null; codes: string[] }

export type DraftStatus = "pending" | "approved" | "rejected"

export type DraftRecord = {
  id: string
  type: SubmissionType
  weekEnding: string
  factPackHash: string
  factPackVersion: string
  promptVersion: string
  submittedBy: { userId: string; name: string; role: IntakeRole; via: "paste" | "api" }
  muse: { name: string; version?: string }
  payload: Submission
  contentHash: string
  checks: string[]
  citedFacts: string[]
  status: DraftStatus
  createdAt: string
  decidedAt: string | null
  decidedBy: { userId: string; name: string } | null
}

export type DraftInput = Omit<DraftRecord, "id" | "status" | "createdAt" | "decidedAt" | "decidedBy" | "contentHash">

export type RegisterEntry = {
  id: string
  draftId: string
  action: ProposedAction
  approvedBy: string
  approvedAt: string
  weekEnding: string
}

export type CreateTokenInput = {
  weekEnding: string
  factPackHash: string
  role: IntakeRole
  allowedTypes: SubmissionType[]
  issuer: { userId: string; name: string }
  nowMs: number
}

export type AddDraftResult = { ok: true; draft: DraftRecord; duplicate: boolean } | { ok: false; reason: "token-used" }
export type DecideResult = { ok: true; draft: DraftRecord } | { ok: false; reason: string }

/**
 * Storage for Muse intake. Two adapters: in-memory (preview, which shares the
 * production database) and Postgres (production, scripts/muse-intake.sql).
 */
export interface IntakeStore {
  readonly mode: "preview-memory" | "postgres"
  audit(kind: AuditKind, actor: string, ref: string | null, codes?: string[], nowMs?: number): Promise<void>
  auditEvents(limit?: number): Promise<AuditEvent[]>
  createToken(input: CreateTokenInput): Promise<{ token: string; record: IntakeTokenRecord }>
  findTokenByHash(hash: string): Promise<IntakeTokenRecord | undefined>
  getToken(id: string): Promise<IntakeTokenRecord | undefined>
  listTokens(issuerUserId?: string, limit?: number): Promise<IntakeTokenRecord[]>
  revokeToken(id: string, actor: string, nowMs: number): Promise<boolean>
  /** Counts a signed but invalid attempt; revokes the token after too many. */
  recordFailedAttempt(id: string, nowMs: number): Promise<number>
  /** False when this idempotency key was already seen for the token (replay). */
  claimIdempotencyKey(tokenId: string, key: string, nowMs: number): Promise<boolean>
  /** Best-effort per-instance limiter. False when the caller is over the limit. */
  allow(key: string, nowMs: number, limit?: number, windowMs?: number): Promise<boolean>
  /**
   * Stores a validated draft, deduped by content. When consumeTokenId is given the
   * token is marked used in the same atomic step; if it was already used, revoked or
   * expired nothing is stored.
   */
  addDraft(input: DraftInput, nowMs: number, consumeTokenId?: string): Promise<AddDraftResult>
  listDrafts(weekEnding?: string, limit?: number): Promise<DraftRecord[]>
  getDraft(id: string): Promise<DraftRecord | undefined>
  /** The approval gate: only a pending draft can be decided, and only approval makes anything live. */
  decide(id: string, decision: "approved" | "rejected", by: { userId: string; name: string }, nowMs: number): Promise<DecideResult>
  /** Latest approved COO/CEO narrative for the week; null means show the deterministic fallback. */
  approvedNarrative(weekEnding: string, kind: "coo" | "ceo"): Promise<DraftRecord | null>
  register(weekEnding?: string): Promise<RegisterEntry[]>
}

export const actionsOf = (d: Pick<DraftRecord, "payload">): ProposedAction[] => d.payload.narrative?.actions ?? d.payload.actions ?? []

/** Sliding-window limiter, per process. */
export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>()
  allow(key: string, nowMs: number, limit = 20, windowMs = 60_000): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => nowMs - t < windowMs)
    if (recent.length >= limit) {
      this.hits.set(key, recent)
      return false
    }
    recent.push(nowMs)
    this.hits.set(key, recent)
    if (this.hits.size > 5000) for (const k of this.hits.keys()) { this.hits.delete(k); if (this.hits.size <= 4000) break }
    return true
  }
}
