import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { previewWriteBlock } from "@/lib/payslip-schema"

export const STAGE9_TABLES = [
  "payslip_intake_items",
  "apprentice_week_closes",
  "hr_evidence_exports",
  "rule_watch_sources",
  "rule_change_proposals",
  "access_reviews",
  "access_review_decisions",
  "cadence_attestations",
  "change_register",
  "automation_nudges",
  "site_standards_photos",
  "site_standards_reviews",
  "customer_signals",
] as const

/** All Stage 9 tables exist (scripts/stage-9-automation.sql applied). */
export const stage9SchemaReady = cache(async (): Promise<boolean> => {
  try {
    const res = await db.execute(sql`
      select count(*)::int as n from unnest(${sql.raw(
        `array[${STAGE9_TABLES.map((t) => `'${t}'`).join(",")}]`,
      )}) as t(name) where to_regclass('public.' || t.name) is not null
    `)
    const row = (res as unknown as { rows: Record<string, unknown>[] }).rows?.[0] ?? (res as unknown as Record<string, unknown>[])[0]
    return Number(row?.n) === STAGE9_TABLES.length
  } catch (e) {
    console.error("[automation] schema readiness check failed", e)
    return false
  }
})

export const STAGE9_MIGRATION_PENDING =
  "This automation isn't switched on yet: the Stage 9 database migration hasn't been applied. Nothing was saved."

export const PREVIEW_JOB_BLOCK =
  "Preview build: scheduled automation jobs, emails and nudges never run here because preview shares the live database."

/** Why a Stage 9 write must be refused right now, or null when it may proceed. */
export async function automationWriteBlock(): Promise<string | null> {
  const preview = previewWriteBlock()
  if (preview) return preview
  if (!(await stage9SchemaReady())) return STAGE9_MIGRATION_PENDING
  return null
}

/**
 * Scheduled jobs, emails and nudges: never in preview (no override), and only
 * once the migration exists.
 */
export async function automationJobBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV === "preview") return PREVIEW_JOB_BLOCK
  if (!(await stage9SchemaReady())) return STAGE9_MIGRATION_PENDING
  return null
}
