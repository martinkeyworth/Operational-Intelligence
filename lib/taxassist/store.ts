import "server-only"
// Where TaxAssist runs and their audit entries live.
//
// PREVIEW / LOCAL ("sandbox"): preview shares the PRODUCTION database, so
// nothing is ever written there. Runs and audit entries are kept in a signed,
// compressed cookie for the signed-in HR user only. Clearing it resets the
// sandbox. Inputs are still read live (SELECT only).
//
// PRODUCTION ("database"): taxassist_payroll_runs + hr_audit_log, only once
// scripts/stage-15-taxassist-payroll.sql has been applied. Until then every
// write is refused with a clear message.
import { createHmac, timingSafeEqual } from "node:crypto"
import { gunzipSync, gzipSync } from "node:zlib"
import { cookies } from "next/headers"
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { audit as hrAudit } from "@/lib/hr-audit"
import { AUDIT_ENTITY, type AuditRecord, type Run } from "@/lib/taxassist/run-shared"

export type StoreMode = "sandbox" | "database"
export const storeMode = (): StoreMode => (process.env.VERCEL_ENV === "production" ? "database" : "sandbox")

export const MIGRATION_PENDING =
  "TaxAssist payroll isn't switched on yet: the Stage 15 database migration hasn't been applied. Nothing was saved."

type Row = Record<string, unknown>
async function rows(q: SQL): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}

export async function schemaReady(): Promise<boolean> {
  try {
    const [r] = await rows(sql`select to_regclass('public.taxassist_payroll_runs') is not null as ok`)
    return Boolean(r?.ok)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Sandbox cookie
// ---------------------------------------------------------------------------

const COOKIE = "ltz_taxassist_sandbox"
const CHUNK = 3600
const MAX_CHUNKS = 8
const MAX_RUNS = 6
const MAX_AUDIT = 60

type Sandbox = { uid: string; runs: Run[]; audit: AuditRecord[] }

function key(): string {
  const k = process.env.BETTER_AUTH_SECRET
  if (!k) throw new Error("Sandbox unavailable: signing secret not configured.")
  return k
}
const sign = (data: string) => createHmac("sha256", key()).update(`taxassist-sandbox:${data}`).digest("base64url")

async function readSandbox(uid: string): Promise<Sandbox> {
  const jar = await cookies()
  const n = Number(jar.get(`${COOKIE}_n`)?.value ?? 0)
  const empty: Sandbox = { uid, runs: [], audit: [] }
  if (!n || n > MAX_CHUNKS) return empty
  let packed = ""
  for (let i = 0; i < n; i++) packed += jar.get(`${COOKIE}_${i}`)?.value ?? ""
  const [data, mac] = packed.split(".")
  if (!data || !mac) return empty
  const expected = Buffer.from(sign(data))
  const given = Buffer.from(mac)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return empty
  try {
    const parsed = JSON.parse(gunzipSync(Buffer.from(data, "base64url")).toString("utf8")) as Sandbox
    return parsed.uid === uid ? parsed : empty
  } catch {
    return empty
  }
}

async function writeSandbox(s: Sandbox): Promise<void> {
  const trimmed: Sandbox = {
    uid: s.uid,
    runs: [...s.runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_RUNS),
    audit: s.audit.slice(-MAX_AUDIT),
  }
  let data = gzipSync(JSON.stringify(trimmed)).toString("base64url")
  // Drop the oldest runs until it fits.
  while (data.length + 44 > CHUNK * MAX_CHUNKS && trimmed.runs.length > 1) {
    trimmed.runs.pop()
    data = gzipSync(JSON.stringify(trimmed)).toString("base64url")
  }
  const packed = `${data}.${sign(data)}`
  const jar = await cookies()
  const opts = { httpOnly: true, secure: true, sameSite: "none" as const, path: "/admin/taxassist", maxAge: 60 * 60 * 24 * 14 }
  const parts = Math.ceil(packed.length / CHUNK)
  for (let i = 0; i < MAX_CHUNKS; i++) {
    if (i < parts) jar.set(`${COOKIE}_${i}`, packed.slice(i * CHUNK, (i + 1) * CHUNK), opts)
    else jar.delete({ name: `${COOKIE}_${i}`, path: opts.path })
  }
  jar.set(`${COOKIE}_n`, String(parts), opts)
}

export async function clearSandbox(): Promise<void> {
  const jar = await cookies()
  for (let i = 0; i < MAX_CHUNKS; i++) jar.delete({ name: `${COOKIE}_${i}`, path: "/admin/taxassist" })
  jar.delete({ name: `${COOKIE}_n`, path: "/admin/taxassist" })
}

// ---------------------------------------------------------------------------
// Database (production, after migration)
// ---------------------------------------------------------------------------

function rowToRun(r: Row): Run {
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
  return {
    weekStart: iso(r.week_start),
    weekEnd: iso(r.week_end),
    version: Number(r.version),
    idempotencyKey: String(r.idempotency_key),
    status: r.status as Run["status"],
    trigger: r.trigger as Run["trigger"],
    snapshot: r.snapshot as Run["snapshot"],
    contentHash: String(r.content_hash),
    createdAt: new Date(String(r.created_at)).toISOString(),
    createdBy: { id: r.created_by_user_id == null ? null : String(r.created_by_user_id), name: String(r.created_by_name) },
    decision: (r.decision ?? null) as Run["decision"],
    supersededByVersion: r.superseded_by_version == null ? null : Number(r.superseded_by_version),
  }
}

// ---------------------------------------------------------------------------
// Public API (same shape in both modes)
// ---------------------------------------------------------------------------

export type Store = {
  mode: StoreMode
  ready: boolean
  listRuns(): Promise<Run[]>
  /** Insert new run + mark older versions superseded, atomically. Returns false if the key already exists. */
  insert(run: Run, supersede: number[]): Promise<boolean>
  /** Persist a decision. Only status + decision change; snapshot is never rewritten. */
  saveDecision(run: Run): Promise<void>
  audit(e: AuditRecord): Promise<void>
  listAudit(): Promise<AuditRecord[]>
}

export async function getStore(uid: string): Promise<Store> {
  if (storeMode() === "sandbox") {
    return {
      mode: "sandbox",
      ready: true,
      async listRuns() {
        return (await readSandbox(uid)).runs
      },
      async insert(run, supersede) {
        const s = await readSandbox(uid)
        if (s.runs.some((r) => r.idempotencyKey === run.idempotencyKey)) return false
        s.runs = s.runs.map((r) =>
          r.weekEnd === run.weekEnd && supersede.includes(r.version) ? { ...r, status: "superseded", supersededByVersion: run.version } : r,
        )
        s.runs.push(run)
        await writeSandbox(s)
        return true
      },
      async saveDecision(run) {
        const s = await readSandbox(uid)
        s.runs = s.runs.map((r) =>
          r.idempotencyKey === run.idempotencyKey && r.contentHash === run.contentHash ? { ...r, status: run.status, decision: run.decision } : r,
        )
        await writeSandbox(s)
      },
      async audit(e) {
        const s = await readSandbox(uid)
        s.audit.push(e)
        await writeSandbox(s)
      },
      async listAudit() {
        return [...(await readSandbox(uid)).audit].reverse()
      },
    }
  }

  const ready = await schemaReady()
  const guard = () => {
    if (!ready) throw new Error(MIGRATION_PENDING)
  }
  return {
    mode: "database",
    ready,
    async listRuns() {
      if (!ready) return []
      return (await rows(sql`select * from taxassist_payroll_runs order by week_end desc, version desc limit 80`)).map(rowToRun)
    },
    async insert(run, supersede) {
      guard()
      return db.transaction(async (tx) => {
        const res = await tx.execute(sql`
          insert into taxassist_payroll_runs
            (week_start, week_end, version, idempotency_key, status, trigger, snapshot, content_hash, created_by_user_id, created_by_name)
          values (${run.weekStart}, ${run.weekEnd}, ${run.version}, ${run.idempotencyKey}, ${run.status}, ${run.trigger},
                  ${JSON.stringify(run.snapshot)}::jsonb, ${run.contentHash}, ${run.createdBy.id}, ${run.createdBy.name})
          on conflict do nothing
          returning version`)
        const created = ((res as unknown as { rows?: Row[] }).rows ?? []).length > 0
        if (created && supersede.length)
          await tx.execute(sql`
            update taxassist_payroll_runs set status = 'superseded', superseded_by_version = ${run.version}
            where week_end = ${run.weekEnd} and version = any(${`{${supersede.join(",")}}`}::int[])
              and status in ('pending_hr', 'changes_requested', 'approved')`)
        return created
      })
    },
    async saveDecision(run) {
      guard()
      await rows(sql`
        update taxassist_payroll_runs set status = ${run.status}, decision = ${JSON.stringify(run.decision)}::jsonb
        where idempotency_key = ${run.idempotencyKey} and content_hash = ${run.contentHash} and status = 'pending_hr'`)
    },
    async audit(e) {
      guard()
      await hrAudit({ barberId: null, entity: e.entity, entityId: e.entityId, action: e.action, summary: e.summary, detail: e.detail, actor: e.actor })
    },
    async listAudit() {
      if (!ready) return []
      const r = await rows(sql`
        select entity, entity_id, action, summary, detail, actor_user_id, actor_name, created_at
        from hr_audit_log where entity = ${AUDIT_ENTITY} order by id desc limit 200`)
      return r.map((x) => ({
        entity: AUDIT_ENTITY,
        entityId: String(x.entity_id),
        action: x.action as AuditRecord["action"],
        summary: String(x.summary),
        actor: { id: x.actor_user_id == null ? null : String(x.actor_user_id), name: String(x.actor_name) },
        at: new Date(String(x.created_at)).toISOString(),
        detail: x.detail as AuditRecord["detail"],
      }))
    },
  }
}
