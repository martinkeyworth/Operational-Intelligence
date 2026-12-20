import { randomBytes } from "node:crypto"
import { MAX_TOKEN_ATTEMPTS, TOKEN_TTL_MS, canonicalJson, hashToken, mintToken, sha256, type IntakeRole, type IntakeTokenRecord, type SubmissionType } from "@/lib/muse/intake-shared"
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

/* eslint-disable @typescript-eslint/no-explicit-any */
type QueryResult = { rows: any[]; rowCount: number | null }
export type PgClient = { query: (text: string, params?: unknown[]) => Promise<QueryResult>; release: () => void }
export type PgDb = { query: (text: string, params?: unknown[]) => Promise<QueryResult>; connect: () => Promise<PgClient> }
type Q = Pick<PgDb, "query">

export const MUSE_INTAKE_TABLES = ["muse_intake_tokens", "muse_intake_idempotency", "muse_intake_submissions", "muse_intake_register", "muse_intake_audit"] as const

/** True only when every intake table from scripts/muse-intake.sql exists. */
export async function museIntakeSchemaReady(db: Q): Promise<boolean> {
  const r = await db.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1::text[])", [[...MUSE_INTAKE_TABLES]])
  return r.rows[0]?.n === MUSE_INTAKE_TABLES.length
}

const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const at = (ms: number) => new Date(ms)

const TOKEN_COLS = `id, token_hash, week_ending::text AS week_ending, fact_pack_hash, role, allowed_types, issuer_user_id, issuer_name, nonce,
  created_at, expires_at, used_at, revoked_at, attempts`
const SUB_COLS = `id, submission_type, week_ending::text AS week_ending, fact_pack_hash, fact_pack_version, prompt_version, submitted_by, submitted_name,
  submitted_role, via, muse_name, muse_version, payload, content_hash, checks, cited_facts, status, created_at, decided_at, decided_by, decided_name`

function toToken(r: any): IntakeTokenRecord {
  return {
    id: r.id,
    tokenHash: r.token_hash,
    weekEnding: r.week_ending,
    factPackHash: r.fact_pack_hash,
    role: r.role as IntakeRole,
    allowedTypes: r.allowed_types as SubmissionType[],
    issuerUserId: r.issuer_user_id,
    issuerName: r.issuer_name,
    nonce: r.nonce,
    createdAt: iso(r.created_at)!,
    expiresAt: iso(r.expires_at)!,
    usedAt: iso(r.used_at),
    revokedAt: iso(r.revoked_at),
    attempts: Number(r.attempts),
  }
}

function toDraft(r: any): DraftRecord {
  return {
    id: r.id,
    type: r.submission_type,
    weekEnding: r.week_ending,
    factPackHash: r.fact_pack_hash,
    factPackVersion: r.fact_pack_version,
    promptVersion: r.prompt_version,
    submittedBy: { userId: r.submitted_by, name: r.submitted_name, role: r.submitted_role, via: r.via },
    muse: r.muse_version ? { name: r.muse_name, version: r.muse_version } : { name: r.muse_name },
    payload: r.payload,
    contentHash: r.content_hash,
    checks: r.checks,
    citedFacts: r.cited_facts,
    status: r.status,
    createdAt: iso(r.created_at)!,
    decidedAt: iso(r.decided_at),
    decidedBy: r.decided_by ? { userId: r.decided_by, name: r.decided_name } : null,
  }
}

class Abort<T> {
  constructor(readonly value: T) {}
}

/**
 * Production adapter for scripts/muse-intake.sql. Every state change that must
 * be atomic (token use + draft insert, approval + register rows + audit) runs
 * in one transaction with row locks, so it is safe across serverless instances.
 * Rate limiting stays per-instance; brute force is bounded by 256-bit tokens and
 * the DB-backed failed-attempt counter.
 */
export class PgIntakeStore implements IntakeStore {
  readonly mode = "postgres" as const
  private limiter = new SlidingWindowLimiter()

  constructor(
    private readonly db: PgDb,
    private readonly rand: (n: number) => Buffer = randomBytes,
  ) {}

  private id(prefix: string) {
    return `${prefix}_${this.rand(9).toString("base64url")}`
  }

  private async tx<T>(fn: (c: Q) => Promise<T>): Promise<T> {
    const c = await this.db.connect()
    try {
      await c.query("BEGIN")
      const v = await fn(c)
      await c.query("COMMIT")
      return v
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {})
      if (e instanceof Abort) return e.value as T
      throw e
    } finally {
      c.release()
    }
  }

  private async log(q: Q, kind: AuditKind, actor: string, ref: string | null, codes: string[], nowMs: number) {
    await q.query("INSERT INTO muse_intake_audit (at, kind, actor, ref, codes) VALUES ($1, $2, $3, $4, $5)", [at(nowMs), kind, actor, ref, codes.slice(0, 10)])
  }

  async audit(kind: AuditKind, actor: string, ref: string | null, codes: string[] = [], nowMs = Date.now()) {
    await this.log(this.db, kind, actor, ref, codes, nowMs)
  }

  async auditEvents(limit = 50): Promise<AuditEvent[]> {
    const r = await this.db.query("SELECT id, at, kind, actor, ref, codes FROM muse_intake_audit ORDER BY id DESC LIMIT $1", [limit])
    return r.rows.map((x) => ({ id: Number(x.id), at: iso(x.at)!, kind: x.kind, actor: x.actor, ref: x.ref, codes: x.codes }))
  }

  async createToken(input: CreateTokenInput) {
    const token = mintToken(this.rand)
    const id = this.id("tok")
    const row = await this.tx(async (q) => {
      const r = await q.query(
        `INSERT INTO muse_intake_tokens (id, token_hash, week_ending, fact_pack_hash, role, allowed_types, issuer_user_id, issuer_name, nonce, created_at, expires_at)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${TOKEN_COLS}`,
        [id, hashToken(token), input.weekEnding, input.factPackHash, input.role, input.allowedTypes, input.issuer.userId, input.issuer.name,
          this.rand(12).toString("base64url"), at(input.nowMs), at(input.nowMs + TOKEN_TTL_MS)],
      )
      await this.log(q, "token-created", input.issuer.userId, id, [input.role, input.weekEnding], input.nowMs)
      return r.rows[0]
    })
    return { token, record: toToken(row) }
  }

  async findTokenByHash(hash: string) {
    const r = await this.db.query(`SELECT ${TOKEN_COLS} FROM muse_intake_tokens WHERE token_hash = $1`, [hash])
    return r.rows[0] ? toToken(r.rows[0]) : undefined
  }

  async getToken(id: string) {
    const r = await this.db.query(`SELECT ${TOKEN_COLS} FROM muse_intake_tokens WHERE id = $1`, [id])
    return r.rows[0] ? toToken(r.rows[0]) : undefined
  }

  async listTokens(issuerUserId?: string, limit = 50) {
    const r = await this.db.query(
      `SELECT ${TOKEN_COLS} FROM muse_intake_tokens WHERE ($1::text IS NULL OR issuer_user_id = $1) ORDER BY created_at DESC LIMIT $2`,
      [issuerUserId ?? null, limit],
    )
    return r.rows.map(toToken)
  }

  async revokeToken(id: string, actor: string, nowMs: number) {
    return this.tx(async (q) => {
      const r = await q.query("UPDATE muse_intake_tokens SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL AND used_at IS NULL RETURNING id", [id, at(nowMs)])
      if (r.rowCount !== 1) return false
      await this.log(q, "token-revoked", actor, id, [], nowMs)
      return true
    })
  }

  async recordFailedAttempt(id: string, nowMs: number) {
    return this.tx(async (q) => {
      const cur = await q.query("SELECT attempts, revoked_at FROM muse_intake_tokens WHERE id = $1 FOR UPDATE", [id])
      if (!cur.rows[0]) return 0
      const attempts = Number(cur.rows[0].attempts) + 1
      const autoRevoke = attempts >= MAX_TOKEN_ATTEMPTS && cur.rows[0].revoked_at == null
      await q.query("UPDATE muse_intake_tokens SET attempts = $2, revoked_at = CASE WHEN $3 THEN $4 ELSE revoked_at END WHERE id = $1", [id, attempts, autoRevoke, at(nowMs)])
      if (autoRevoke) await this.log(q, "token-auto-revoked", "system", id, ["too-many-attempts"], nowMs)
      return attempts
    })
  }

  async claimIdempotencyKey(tokenId: string, key: string, nowMs: number) {
    const r = await this.db.query(
      "INSERT INTO muse_intake_idempotency (token_id, idempotency_key, seen_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [tokenId, key, at(nowMs)],
    )
    return r.rowCount === 1
  }

  async allow(key: string, nowMs: number, limit = 20, windowMs = 60_000) {
    return this.limiter.allow(key, nowMs, limit, windowMs)
  }

  async addDraft(input: DraftInput, nowMs: number, consumeTokenId?: string): Promise<AddDraftResult> {
    const contentHash = sha256(canonicalJson(input.payload))
    return this.tx<AddDraftResult>(async (q) => {
      if (consumeTokenId) {
        const used = await q.query(
          "UPDATE muse_intake_tokens SET used_at = $2 WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2 RETURNING id",
          [consumeTokenId, at(nowMs)],
        )
        if (used.rowCount !== 1) throw new Abort<AddDraftResult>({ ok: false, reason: "token-used" })
      }
      const existing = await q.query(`SELECT ${SUB_COLS} FROM muse_intake_submissions WHERE content_hash = $1 AND status <> 'rejected' LIMIT 1`, [contentHash])
      if (existing.rows[0]) return { ok: true, draft: toDraft(existing.rows[0]), duplicate: true }
      const id = this.id("msub")
      const ins = await q.query(
        `INSERT INTO muse_intake_submissions (id, submission_type, week_ending, fact_pack_hash, fact_pack_version, prompt_version, submitted_by, submitted_name,
           submitted_role, via, muse_name, muse_version, payload, content_hash, checks, cited_facts, status, created_at)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16, 'pending', $17)
         ON CONFLICT (content_hash) WHERE status <> 'rejected' DO NOTHING
         RETURNING ${SUB_COLS}`,
        [id, input.type, input.weekEnding, input.factPackHash, input.factPackVersion, input.promptVersion, input.submittedBy.userId, input.submittedBy.name,
          input.submittedBy.role, input.submittedBy.via, input.muse.name, input.muse.version ?? null, JSON.stringify(input.payload), contentHash,
          input.checks, input.citedFacts, at(nowMs)],
      )
      if (!ins.rows[0]) {
        const raced = await q.query(`SELECT ${SUB_COLS} FROM muse_intake_submissions WHERE content_hash = $1 AND status <> 'rejected' LIMIT 1`, [contentHash])
        return { ok: true, draft: toDraft(raced.rows[0]), duplicate: true }
      }
      await this.log(q, "draft-created", input.submittedBy.userId, id, [input.type, input.submittedBy.via], nowMs)
      return { ok: true, draft: toDraft(ins.rows[0]), duplicate: false }
    })
  }

  async listDrafts(weekEnding?: string, limit = 50) {
    const r = await this.db.query(
      `SELECT ${SUB_COLS} FROM muse_intake_submissions WHERE ($1::date IS NULL OR week_ending = $1::date) ORDER BY created_at DESC LIMIT $2`,
      [weekEnding ?? null, limit],
    )
    return r.rows.map(toDraft)
  }

  async getDraft(id: string) {
    const r = await this.db.query(`SELECT ${SUB_COLS} FROM muse_intake_submissions WHERE id = $1`, [id])
    return r.rows[0] ? toDraft(r.rows[0]) : undefined
  }

  async decide(id: string, decision: "approved" | "rejected", by: { userId: string; name: string }, nowMs: number): Promise<DecideResult> {
    return this.tx<DecideResult>(async (q) => {
      const cur = await q.query(`SELECT ${SUB_COLS} FROM muse_intake_submissions WHERE id = $1 FOR UPDATE`, [id])
      if (!cur.rows[0]) return { ok: false, reason: "Submission not found." }
      if (cur.rows[0].status !== "pending") return { ok: false, reason: "Submission has already been decided." }
      const upd = await q.query(
        `UPDATE muse_intake_submissions SET status = $2, decided_at = $3, decided_by = $4, decided_name = $5 WHERE id = $1 AND status = 'pending' RETURNING ${SUB_COLS}`,
        [id, decision, at(nowMs), by.userId, by.name],
      )
      const draft = toDraft(upd.rows[0])
      if (decision === "approved")
        for (const a of actionsOf(draft))
          await q.query(
            "INSERT INTO muse_intake_register (id, submission_id, week_ending, action, approved_by, approved_at) VALUES ($1, $2, $3::date, $4::jsonb, $5, $6)",
            [this.id("mact"), id, draft.weekEnding, JSON.stringify(a), by.name, at(nowMs)],
          )
      await this.log(q, decision, by.userId, id, [draft.type], nowMs)
      return { ok: true, draft }
    })
  }

  async approvedNarrative(weekEnding: string, kind: "coo" | "ceo") {
    const r = await this.db.query(
      `SELECT ${SUB_COLS} FROM muse_intake_submissions WHERE status = 'approved' AND submission_type = $2 AND week_ending = $1::date ORDER BY decided_at DESC LIMIT 1`,
      [weekEnding, kind],
    )
    return r.rows[0] ? toDraft(r.rows[0]) : null
  }

  async register(weekEnding?: string): Promise<RegisterEntry[]> {
    const r = await this.db.query(
      `SELECT id, submission_id, week_ending::text AS week_ending, action, approved_by, approved_at FROM muse_intake_register
       WHERE ($1::date IS NULL OR week_ending = $1::date) ORDER BY approved_at, id`,
      [weekEnding ?? null],
    )
    return r.rows.map((x) => ({ id: x.id, draftId: x.submission_id, action: x.action, approvedBy: x.approved_by, approvedAt: iso(x.approved_at)!, weekEnding: x.week_ending }))
  }
}
