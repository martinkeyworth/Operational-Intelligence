import { randomBytes } from "node:crypto"
import {
  MAX_TOKEN_ATTEMPTS,
  TOKEN_TTL_MS,
  canonicalJson,
  hashToken,
  mintToken,
  sha256,
  type IntakeRole,
  type IntakeTokenRecord,
  type Submission,
  type SubmissionType,
} from "@/lib/muse/intake-shared"
import type { ProposedAction } from "@/lib/muse/narrative-shared"

/**
 * PREVIEW-ONLY storage adapter. Preview shares the production database, so
 * nothing here touches it: state lives in process memory and is lost when the
 * server restarts. Production needs the Postgres adapter described in
 * scripts/muse-intake.sql (not applied); until then intake is disabled there.
 */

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

export type RegisterEntry = {
  id: string
  draftId: string
  action: ProposedAction
  approvedBy: string
  approvedAt: string
  weekEnding: string
}

export class MemoryIntakeStore {
  readonly mode = "preview-memory" as const
  private tokens = new Map<string, IntakeTokenRecord>()
  private byHash = new Map<string, string>()
  private idem = new Map<string, number>()
  private rate = new Map<string, number[]>()
  private drafts: DraftRecord[] = []
  private registerList: RegisterEntry[] = []
  private auditLog: AuditEvent[] = []
  private seq = 0

  constructor(private readonly rand: (n: number) => Buffer = randomBytes) {}

  private id(prefix: string) {
    return `${prefix}_${this.rand(9).toString("base64url")}`
  }

  audit(kind: AuditKind, actor: string, ref: string | null, codes: string[] = [], nowMs = Date.now()) {
    this.auditLog.push({ id: ++this.seq, at: new Date(nowMs).toISOString(), kind, actor, ref, codes: codes.slice(0, 10) })
    if (this.auditLog.length > 500) this.auditLog.shift()
  }

  auditEvents(): AuditEvent[] {
    return [...this.auditLog].reverse()
  }

  // ---- tokens ----------------------------------------------------------------

  createToken(input: {
    weekEnding: string
    factPackHash: string
    role: IntakeRole
    allowedTypes: SubmissionType[]
    issuer: { userId: string; name: string }
    nowMs: number
  }): { token: string; record: IntakeTokenRecord } {
    const token = mintToken(this.rand)
    const record: IntakeTokenRecord = {
      id: this.id("tok"),
      tokenHash: hashToken(token),
      weekEnding: input.weekEnding,
      factPackHash: input.factPackHash,
      role: input.role,
      allowedTypes: input.allowedTypes,
      issuerUserId: input.issuer.userId,
      issuerName: input.issuer.name,
      nonce: this.rand(12).toString("base64url"),
      createdAt: new Date(input.nowMs).toISOString(),
      expiresAt: new Date(input.nowMs + TOKEN_TTL_MS).toISOString(),
      usedAt: null,
      revokedAt: null,
      attempts: 0,
    }
    this.tokens.set(record.id, record)
    this.byHash.set(record.tokenHash, record.id)
    this.audit("token-created", input.issuer.userId, record.id, [input.role, input.weekEnding], input.nowMs)
    return { token, record }
  }

  findTokenByHash(hash: string): IntakeTokenRecord | undefined {
    const id = this.byHash.get(hash)
    return id ? this.tokens.get(id) : undefined
  }

  listTokens(issuerUserId?: string): IntakeTokenRecord[] {
    return [...this.tokens.values()].filter((t) => !issuerUserId || t.issuerUserId === issuerUserId).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  }

  revokeToken(id: string, actor: string, nowMs: number): boolean {
    const t = this.tokens.get(id)
    if (!t || t.revokedAt || t.usedAt) return false
    t.revokedAt = new Date(nowMs).toISOString()
    this.audit("token-revoked", actor, id, [], nowMs)
    return true
  }

  /** Atomic in a single process: only the first caller wins. */
  consumeToken(id: string, nowMs: number): boolean {
    const t = this.tokens.get(id)
    if (!t || t.usedAt || t.revokedAt) return false
    t.usedAt = new Date(nowMs).toISOString()
    return true
  }

  /** Counts a signed but invalid attempt; revokes the token after too many. */
  recordFailedAttempt(id: string, nowMs: number): number {
    const t = this.tokens.get(id)
    if (!t) return 0
    t.attempts += 1
    if (t.attempts >= MAX_TOKEN_ATTEMPTS && !t.revokedAt) {
      t.revokedAt = new Date(nowMs).toISOString()
      this.audit("token-auto-revoked", "system", id, ["too-many-attempts"], nowMs)
    }
    return t.attempts
  }

  /** Returns false if this idempotency key was already seen for the token (replay). */
  claimIdempotencyKey(tokenId: string, key: string, nowMs: number): boolean {
    for (const [k, at] of this.idem) if (nowMs - at > 24 * 3600_000) this.idem.delete(k)
    const k = `${tokenId}:${key}`
    if (this.idem.has(k)) return false
    this.idem.set(k, nowMs)
    return true
  }

  /** Sliding-window limiter. Returns false when the caller is over the limit. */
  allow(key: string, nowMs: number, limit = 20, windowMs = 60_000): boolean {
    const hits = (this.rate.get(key) ?? []).filter((t) => nowMs - t < windowMs)
    if (hits.length >= limit) {
      this.rate.set(key, hits)
      return false
    }
    hits.push(nowMs)
    this.rate.set(key, hits)
    return true
  }

  // ---- drafts ----------------------------------------------------------------

  findByContent(contentHash: string): DraftRecord | undefined {
    return this.drafts.find((d) => d.contentHash === contentHash && d.status !== "rejected")
  }

  addDraft(input: Omit<DraftRecord, "id" | "status" | "createdAt" | "decidedAt" | "decidedBy" | "contentHash">, nowMs: number): DraftRecord {
    const contentHash = sha256(canonicalJson(input.payload))
    const existing = this.findByContent(contentHash)
    if (existing) return existing
    const d: DraftRecord = { ...input, id: this.id("msub"), contentHash, status: "pending", createdAt: new Date(nowMs).toISOString(), decidedAt: null, decidedBy: null }
    this.drafts.push(d)
    this.audit("draft-created", input.submittedBy.userId, d.id, [d.type, input.submittedBy.via], nowMs)
    return d
  }

  listDrafts(weekEnding?: string): DraftRecord[] {
    return this.drafts.filter((d) => !weekEnding || d.weekEnding === weekEnding).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  }

  getDraft(id: string): DraftRecord | undefined {
    return this.drafts.find((d) => d.id === id)
  }

  /** The approval gate: only a pending draft can be decided, and only approval makes anything live. */
  decide(id: string, decision: "approved" | "rejected", by: { userId: string; name: string }, nowMs: number): { ok: true; draft: DraftRecord } | { ok: false; reason: string } {
    const d = this.getDraft(id)
    if (!d) return { ok: false, reason: "Submission not found." }
    if (d.status !== "pending") return { ok: false, reason: "Submission has already been decided." }
    d.status = decision
    d.decidedAt = new Date(nowMs).toISOString()
    d.decidedBy = by
    if (decision === "approved") {
      const actions = d.payload.narrative?.actions ?? d.payload.actions ?? []
      for (const a of actions)
        this.registerList.push({ id: this.id("mact"), draftId: d.id, action: a, approvedBy: by.name, approvedAt: d.decidedAt, weekEnding: d.weekEnding })
    }
    this.audit(decision, by.userId, d.id, [d.type], nowMs)
    return { ok: true, draft: d }
  }

  /** Latest approved COO/CEO narrative for the week; null means show the deterministic fallback. */
  approvedNarrative(weekEnding: string, kind: "coo" | "ceo"): DraftRecord | null {
    return this.drafts.filter((d) => d.status === "approved" && d.type === kind && d.weekEnding === weekEnding).sort((a, b) => ((a.decidedAt ?? "") < (b.decidedAt ?? "") ? 1 : -1))[0] ?? null
  }

  register(weekEnding?: string): RegisterEntry[] {
    return this.registerList.filter((r) => !weekEnding || r.weekEnding === weekEnding)
  }
}
