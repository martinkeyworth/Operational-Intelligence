import { randomBytes } from "node:crypto"
import { MAX_TOKEN_ATTEMPTS, TOKEN_TTL_MS, canonicalJson, hashToken, mintToken, sha256, type IntakeTokenRecord } from "@/lib/muse/intake-shared"
import {
  SlidingWindowLimiter,
  actionsOf,
  type AddDraftResult,
  type AuditEvent,
  type AuditKind,
  type CreateTokenInput,
  type DecideResult,
  type DraftInput,
  type DraftRecord,
  type IntakeStore,
  type RegisterEntry,
} from "@/lib/muse/intake-store-shared"

export type { AuditEvent, AuditKind, DraftRecord, DraftStatus, RegisterEntry } from "@/lib/muse/intake-store-shared"

/**
 * PREVIEW-ONLY adapter. Preview shares the production database, so nothing here
 * touches it: state lives in process memory and is lost on restart. Production
 * uses PgIntakeStore (lib/muse/intake-pg.ts).
 */
export class MemoryIntakeStore implements IntakeStore {
  readonly mode = "preview-memory" as const
  private tokens = new Map<string, IntakeTokenRecord>()
  private byHash = new Map<string, string>()
  private idem = new Map<string, number>()
  private limiter = new SlidingWindowLimiter()
  private drafts: DraftRecord[] = []
  private registerList: RegisterEntry[] = []
  private auditLog: AuditEvent[] = []
  private seq = 0

  constructor(private readonly rand: (n: number) => Buffer = randomBytes) {}

  private id(prefix: string) {
    return `${prefix}_${this.rand(9).toString("base64url")}`
  }

  private log(kind: AuditKind, actor: string, ref: string | null, codes: string[] = [], nowMs = Date.now()) {
    this.auditLog.push({ id: ++this.seq, at: new Date(nowMs).toISOString(), kind, actor, ref, codes: codes.slice(0, 10) })
    if (this.auditLog.length > 500) this.auditLog.shift()
  }

  async audit(kind: AuditKind, actor: string, ref: string | null, codes: string[] = [], nowMs = Date.now()) {
    this.log(kind, actor, ref, codes, nowMs)
  }

  async auditEvents(limit = 50): Promise<AuditEvent[]> {
    return [...this.auditLog].reverse().slice(0, limit)
  }

  async createToken(input: CreateTokenInput) {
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
    this.log("token-created", input.issuer.userId, record.id, [input.role, input.weekEnding], input.nowMs)
    return { token, record: { ...record } }
  }

  async findTokenByHash(hash: string) {
    const id = this.byHash.get(hash)
    const t = id ? this.tokens.get(id) : undefined
    return t ? { ...t } : undefined
  }

  async getToken(id: string) {
    const t = this.tokens.get(id)
    return t ? { ...t } : undefined
  }

  async listTokens(issuerUserId?: string, limit = 50) {
    return [...this.tokens.values()]
      .filter((t) => !issuerUserId || t.issuerUserId === issuerUserId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, limit)
      .map((t) => ({ ...t }))
  }

  async revokeToken(id: string, actor: string, nowMs: number) {
    const t = this.tokens.get(id)
    if (!t || t.revokedAt || t.usedAt) return false
    t.revokedAt = new Date(nowMs).toISOString()
    this.log("token-revoked", actor, id, [], nowMs)
    return true
  }

  async recordFailedAttempt(id: string, nowMs: number) {
    const t = this.tokens.get(id)
    if (!t) return 0
    t.attempts += 1
    if (t.attempts >= MAX_TOKEN_ATTEMPTS && !t.revokedAt) {
      t.revokedAt = new Date(nowMs).toISOString()
      this.log("token-auto-revoked", "system", id, ["too-many-attempts"], nowMs)
    }
    return t.attempts
  }

  async claimIdempotencyKey(tokenId: string, key: string, nowMs: number) {
    for (const [k, at] of this.idem) if (nowMs - at > 24 * 3600_000) this.idem.delete(k)
    const k = `${tokenId}:${key}`
    if (this.idem.has(k)) return false
    this.idem.set(k, nowMs)
    return true
  }

  async allow(key: string, nowMs: number, limit = 20, windowMs = 60_000) {
    return this.limiter.allow(key, nowMs, limit, windowMs)
  }

  async addDraft(input: DraftInput, nowMs: number, consumeTokenId?: string): Promise<AddDraftResult> {
    if (consumeTokenId) {
      const t = this.tokens.get(consumeTokenId)
      if (!t || t.usedAt || t.revokedAt || Date.parse(t.expiresAt) <= nowMs) return { ok: false, reason: "token-used" }
      t.usedAt = new Date(nowMs).toISOString()
    }
    const contentHash = sha256(canonicalJson(input.payload))
    const existing = this.drafts.find((d) => d.contentHash === contentHash && d.status !== "rejected")
    if (existing) return { ok: true, draft: existing, duplicate: true }
    const d: DraftRecord = { ...input, id: this.id("msub"), contentHash, status: "pending", createdAt: new Date(nowMs).toISOString(), decidedAt: null, decidedBy: null }
    this.drafts.push(d)
    this.log("draft-created", input.submittedBy.userId, d.id, [d.type, input.submittedBy.via], nowMs)
    return { ok: true, draft: d, duplicate: false }
  }

  async listDrafts(weekEnding?: string, limit = 50) {
    return this.drafts
      .filter((d) => !weekEnding || d.weekEnding === weekEnding)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, limit)
  }

  async getDraft(id: string) {
    return this.drafts.find((d) => d.id === id)
  }

  async decide(id: string, decision: "approved" | "rejected", by: { userId: string; name: string }, nowMs: number): Promise<DecideResult> {
    const d = this.drafts.find((x) => x.id === id)
    if (!d) return { ok: false, reason: "Submission not found." }
    if (d.status !== "pending") return { ok: false, reason: "Submission has already been decided." }
    d.status = decision
    d.decidedAt = new Date(nowMs).toISOString()
    d.decidedBy = by
    if (decision === "approved")
      for (const a of actionsOf(d))
        this.registerList.push({ id: this.id("mact"), draftId: d.id, action: a, approvedBy: by.name, approvedAt: d.decidedAt, weekEnding: d.weekEnding })
    this.log(decision, by.userId, d.id, [d.type], nowMs)
    return { ok: true, draft: d }
  }

  async approvedNarrative(weekEnding: string, kind: "coo" | "ceo") {
    return (
      this.drafts
        .filter((d) => d.status === "approved" && d.type === kind && d.weekEnding === weekEnding)
        .sort((a, b) => ((a.decidedAt ?? "") < (b.decidedAt ?? "") ? 1 : -1))[0] ?? null
    )
  }

  async register(weekEnding?: string) {
    return this.registerList.filter((r) => !weekEnding || r.weekEnding === weekEnding)
  }
}
