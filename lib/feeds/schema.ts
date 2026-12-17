import "server-only"
import { cache } from "react"
import { sql, type SQL } from "drizzle-orm"
import { db } from "@/lib/db"
import { previewWriteBlock } from "@/lib/payslip-schema"

export const STAGE11_TABLES = ["feed_queue", "feed_records", "feed_runs", "feed_manual_values", "feed_exceptions", "feed_audit_log"] as const

export type Row = Record<string, unknown>

export async function rows(q: SQL): Promise<Row[]> {
  const res = (await db.execute(q)) as unknown as { rows?: Row[] } | Row[]
  return Array.isArray(res) ? res : (res.rows ?? [])
}

/** All Stage 11 tables exist (scripts/stage-11-data-feeds.sql applied). */
export const stage11SchemaReady = cache(async (): Promise<boolean> => {
  try {
    const [r] = await rows(sql`
      select count(*)::int as n from unnest(${sql.raw(`array[${STAGE11_TABLES.map((t) => `'${t}'`).join(",")}]`)}) as t(name)
      where to_regclass('public.' || t.name) is not null`)
    return Number(r?.n) === STAGE11_TABLES.length
  } catch (e) {
    console.error("[feeds] schema readiness check failed", e)
    return false
  }
})

export const STAGE11_MIGRATION_PENDING =
  "Data feeds aren't switched on yet: the Stage 11 database migration hasn't been applied. Nothing was saved."

/** Why a Stage 11 write must be refused right now, or null when it may proceed. */
export async function feedWriteBlock(): Promise<string | null> {
  const preview = previewWriteBlock()
  if (preview) return preview
  if (!(await stage11SchemaReady())) return STAGE11_MIGRATION_PENDING
  return null
}

/** Polls and exception sync never run in preview (shared live database), with no override. */
export async function feedJobBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV === "preview") return "Preview build: feed polling never runs here because preview shares the live database."
  if (!(await stage11SchemaReady())) return STAGE11_MIGRATION_PENDING
  return null
}

/** Env presence only; values are never read into the UI or logs. */
export const hasEnv = (name: string) => typeof process.env[name] === "string" && process.env[name]!.length > 0
