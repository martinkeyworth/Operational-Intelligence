import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"

/**
 * Preview deployments use the SAME database as production. Until Martin
 * approves the merge and scripts/stage-6-payslip-import.sql is applied, the
 * stage 6 columns don't exist — so every reader falls back to the stage 5
 * columns and every writer refuses with a clear message.
 */
export const payslipSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const res = await db.execute(sql`
      select
        (select count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'apprentice_payslips'
            and column_name in ('tax_year','tax_week','deleted_at','import_batch_id','total_deductions')) as cols,
        to_regclass('public.payslip_import_batches') is not null as batches,
        exists(select 1 from pg_indexes where tablename = 'apprentice_payslips'
          and indexname = 'apprentice_payslips_employee_week_uniq') as uniq
    `)
    const row = (res as unknown as { rows: Record<string, unknown>[] }).rows?.[0] ?? (res as unknown as Record<string, unknown>[])[0]
    return Number(row?.cols) === 5 && row?.batches === true && row?.uniq === true
  } catch (e) {
    console.error("[payslips] schema readiness check failed", e)
    return false
  }
})

export const MIGRATION_PENDING_MESSAGE =
  "Payslip import isn't switched on yet: the Stage 6 database migration hasn't been applied. Nothing was saved."

export const PREVIEW_LOCK_MESSAGE =
  "This is a preview build, which shares the live database, so payslip changes are locked here. Nothing was saved."

/**
 * Why a payslip write must be refused right now, or null when it may proceed.
 * Preview builds are locked even after the migration, unless
 * PAYSLIP_PREVIEW_WRITES=1 is set for a preview that has its own database.
 */
export async function payslipWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV === "preview" && process.env.PAYSLIP_PREVIEW_WRITES !== "1") {
    return PREVIEW_LOCK_MESSAGE
  }
  if (!(await payslipSchemaReady())) return MIGRATION_PENDING_MESSAGE
  return null
}

/** Same lock for creating person records from the import screen (no migration needed). */
export function previewWriteBlock(): string | null {
  if (process.env.VERCEL_ENV === "preview" && process.env.PAYSLIP_PREVIEW_WRITES !== "1") {
    return PREVIEW_LOCK_MESSAGE
  }
  return null
}

/** Stage 8 confirmation tables exist (scripts/stage-8-payslip-confirmation.sql applied). */
export const payslipConfirmSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const res = await db.execute(sql`
      select to_regclass('public.payslip_confirmations') is not null as c,
             to_regclass('public.payslip_person_settings') is not null as s
    `)
    const row = (res as unknown as { rows: Record<string, unknown>[] }).rows?.[0] ?? (res as unknown as Record<string, unknown>[])[0]
    return row?.c === true && row?.s === true
  } catch (e) {
    console.error("[payslips] confirmation schema check failed", e)
    return false
  }
})

export const CONFIRM_MIGRATION_PENDING_MESSAGE =
  "Payslip confirmation isn't switched on yet: the Stage 8 database migration hasn't been applied. Nothing was saved."

/** Why a confirmation write must be refused right now, or null. */
export async function confirmWriteBlock(): Promise<string | null> {
  const preview = previewWriteBlock()
  if (preview) return preview
  if (!(await payslipConfirmSchemaReady())) return CONFIRM_MIGRATION_PENDING_MESSAGE
  return null
}
