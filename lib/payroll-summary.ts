import "server-only"
import { cache } from "react"
import { desc, eq, inArray, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { payrollSummaryBatches, payrollSummaryPeriods } from "@/lib/db/schema"
import type { AccessUser } from "@/lib/access-types"
import { canManagePayslips, canViewPayslips } from "@/lib/access-rules"
import { getPayslipOwner } from "@/lib/payslips"
import { previewWriteBlock } from "@/lib/payslip-schema"
import { summaryKey, type PeriodType } from "@/lib/payroll-summary-import-shared"

/** scripts/payroll-summary-import.sql has been applied. */
export const payrollSummarySchemaReady = cache(async (): Promise<boolean> => {
  try {
    const res = await db.execute(sql`
      select to_regclass('public.payroll_summary_periods') is not null as p,
             to_regclass('public.payroll_summary_batches') is not null as b,
             exists(select 1 from pg_indexes where tablename = 'payroll_summary_periods'
               and indexname = 'payroll_summary_periods_person_period_uniq') as u`)
    const row = (res as unknown as { rows: Record<string, unknown>[] }).rows?.[0]
    return row?.p === true && row?.b === true && row?.u === true
  } catch (e) {
    console.error("[payroll-summary] schema check failed", e)
    return false
  }
})

export const SUMMARY_MIGRATION_PENDING =
  "Payroll-summary import isn't switched on yet: scripts/payroll-summary-import.sql hasn't been applied. Nothing was saved."

/** Why a commit must be refused right now, or null. Preview builds share the live DB. */
export async function payrollSummaryWriteBlock(): Promise<string | null> {
  const preview = previewWriteBlock()
  if (preview) return preview
  if (!(await payrollSummarySchemaReady())) return SUMMARY_MIGRATION_PENDING
  return null
}

/** summaryKey()s already stored for these people. Empty until migrated. */
export async function getExistingSummaryKeys(personIds: number[]): Promise<Set<string>> {
  if (!personIds.length || !(await payrollSummarySchemaReady())) return new Set()
  const rows = await db
    .select({
      p: payrollSummaryPeriods.personId,
      y: payrollSummaryPeriods.taxYear,
      t: payrollSummaryPeriods.periodType,
      n: payrollSummaryPeriods.periodNumber,
    })
    .from(payrollSummaryPeriods)
    .where(inArray(payrollSummaryPeriods.personId, personIds))
  return new Set(rows.map((r) => summaryKey(r.p, r.y, r.t as PeriodType, r.n)))
}

export type SummaryPeriodRow = {
  id: number
  taxYear: string
  periodType: PeriodType
  periodNumber: number
  payDate: string
  grossPay: number
  incomeTax: number
  employeeNic: number
  employerNic: number
  netPay: number
  batchId: number
  sourceLabel: string
  isHistorical: true
  isSummaryDerived: true
}

/**
 * Payroll-summary periods for one person, newest first. Same visibility as
 * their payslips (the person and HR). Null when the viewer may not see them.
 * Display only — never fed to chases, confirmations or NMW/compliance.
 */
export async function getSummaryPeriodsFor(user: AccessUser, personId: number): Promise<SummaryPeriodRow[] | null> {
  const owner = await getPayslipOwner(personId)
  if (!owner || !canViewPayslips(user, owner)) return null
  if (!(await payrollSummarySchemaReady())) return []
  const rows = await db
    .select()
    .from(payrollSummaryPeriods)
    .where(eq(payrollSummaryPeriods.personId, personId))
    .orderBy(desc(payrollSummaryPeriods.payDate), desc(payrollSummaryPeriods.id))
  return rows.map((r) => ({
    id: r.id,
    taxYear: r.taxYear,
    periodType: r.periodType as PeriodType,
    periodNumber: r.periodNumber,
    payDate: String(r.payDate),
    grossPay: Number(r.grossPay),
    incomeTax: Number(r.incomeTax),
    employeeNic: Number(r.employeeNic),
    employerNic: Number(r.employerNic),
    netPay: Number(r.netPay),
    batchId: r.batchId,
    sourceLabel: r.sourceLabel,
    isHistorical: true,
    isSummaryDerived: true,
  }))
}

export type SummaryBatchRow = {
  id: number
  sourceFilename: string
  importedByName: string
  importedAt: string
  totalRows: number
  createdCount: number
  duplicateCount: number
  unmatchedCount: number
  errorCount: number
  totals: { gross: string; incomeTax: string; employeeNic: string; employerNic: string; netPay: string }
}

export async function getRecentSummaryBatches(user: AccessUser, limit = 10): Promise<SummaryBatchRow[]> {
  if (!canManagePayslips(user) || !(await payrollSummarySchemaReady())) return []
  const rows = await db.select().from(payrollSummaryBatches).orderBy(desc(payrollSummaryBatches.id)).limit(limit)
  return rows.map((r) => ({
    id: r.id,
    sourceFilename: r.sourceFilename,
    importedByName: r.importedByName,
    importedAt: r.importedAt.toISOString(),
    totalRows: r.totalRows,
    createdCount: r.createdCount,
    duplicateCount: r.duplicateCount,
    unmatchedCount: r.unmatchedCount,
    errorCount: r.errorCount,
    totals: {
      gross: String(r.totalGrossPay),
      incomeTax: String(r.totalIncomeTax),
      employeeNic: String(r.totalEmployeeNic),
      employerNic: String(r.totalEmployerNic),
      netPay: String(r.totalNetPay),
    },
  }))
}
