import "server-only"
// Where decision events (the audit log) live.
//
// PREVIEW / LOCAL ("sandbox"): preview shares the PRODUCTION database, so
// nothing is written there. Events are kept in a signed cookie for the
// signed-in user only; clearing it resets the sandbox.
//
// PRODUCTION ("database"): append-only decision_events, only once
// scripts/decision-layer.sql has been applied. Until then writes are refused.
import { createHmac, timingSafeEqual } from "node:crypto"
import { cookies } from "next/headers"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import type { DecisionEvent } from "@/lib/decisions/decision-shared"

export type StoreMode = "sandbox" | "database"
export const storeMode = (): StoreMode => (process.env.VERCEL_ENV === "production" ? "database" : "sandbox")
export const MIGRATION_PENDING = "Decisions aren't switched on yet: scripts/decision-layer.sql hasn't been applied. Nothing was saved."

const COOKIE = "ltz_decisions_sandbox"
const MAX_EVENTS = 40

type Row = Record<string, unknown>
async function rows(q: ReturnType<typeof sql>): Promise<Row[]> {
  const res = await db.execute(q)
  return (res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])
}

export async function schemaReady(): Promise<boolean> {
  try {
    const [r] = await rows(sql`select to_regclass('public.decision_events') is not null as ok`)
    return Boolean(r?.ok)
  } catch {
    return false
  }
}

function key(): string {
  const k = process.env.BETTER_AUTH_SECRET
  if (!k) throw new Error("Sandbox unavailable: signing secret not configured.")
  return k
}
const sign = (data: string) => createHmac("sha256", key()).update(`decisions-sandbox:${data}`).digest("base64url")

async function readSandbox(uid: string): Promise<DecisionEvent[]> {
  const raw = (await cookies()).get(COOKIE)?.value
  if (!raw) return []
  const [data, mac] = raw.split(".")
  if (!data || !mac) return []
  const want = Buffer.from(sign(data))
  const got = Buffer.from(mac)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return []
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as { uid: string; events: DecisionEvent[] }
    return parsed.uid === uid && Array.isArray(parsed.events) ? parsed.events : []
  } catch {
    return []
  }
}

async function writeSandbox(uid: string, events: DecisionEvent[]) {
  const data = Buffer.from(JSON.stringify({ uid, events: events.slice(-MAX_EVENTS) })).toString("base64url")
  ;(await cookies()).set(COOKIE, `${data}.${sign(data)}`, { httpOnly: true, secure: true, sameSite: "lax", path: "/decisions", maxAge: 60 * 60 * 24 * 14 })
}

export async function loadEvents(uid: string): Promise<DecisionEvent[]> {
  if (storeMode() === "sandbox") return readSandbox(uid)
  if (!(await schemaReady())) return []
  const rs = await rows(sql`select payload from decision_events order by id asc`)
  return rs.map((r) => (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as DecisionEvent)
}

export async function appendEvent(uid: string, event: DecisionEvent): Promise<{ ok: true } | { ok: false; error: string }> {
  if (storeMode() === "sandbox") {
    const current = await readSandbox(uid)
    await writeSandbox(uid, [...current, event])
    return { ok: true }
  }
  if (!(await schemaReady())) return { ok: false, error: MIGRATION_PENDING }
  await db.execute(
    sql`insert into decision_events (decision_id, type, actor_email, at, payload) values (${event.decisionId}, ${event.type}, ${event.by}, ${event.at}, ${JSON.stringify(event)}::jsonb)`,
  )
  return { ok: true }
}

export async function resetSandbox() {
  if (storeMode() === "sandbox") (await cookies()).delete({ name: COOKIE, path: "/decisions" })
}
