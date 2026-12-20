import "server-only"
import { is, sql } from "drizzle-orm"
import { PgTable, getTableConfig } from "drizzle-orm/pg-core"
import { db } from "@/lib/db"
import * as appSchema from "@/lib/db/schema"
import * as ledgerSchema from "@/lib/db/ledger-schema"
import vercelConfig from "@/vercel.json"
import pkg from "@/package.json"
import {
  MIGRATION_REGISTRY,
  diffInventory,
  planMigrations,
  schemaFingerprint,
  type AppliedMigration,
} from "@/lib/db/migration-ledger-shared"
import { getRecentCronRuns } from "@/lib/cron-ledger"
import { getRetentionReport } from "@/lib/retention"
import { planAiErrorCleanup } from "@/lib/ai-error-cleanup-shared"
import { blobReadiness, payslipBlobEnabled } from "@/lib/payslip-storage-shared"

type Row = Record<string, unknown>
const rowsOf = (res: unknown): Row[] => (res as { rows?: Row[] }).rows ?? (res as Row[])

export function codeTableNames(): string[] {
  const names = new Set<string>()
  for (const mod of [appSchema, ledgerSchema]) {
    for (const v of Object.values(mod)) if (is(v, PgTable)) names.add(getTableConfig(v).name)
  }
  return [...names].sort()
}

async function liveSchema() {
  const cols = rowsOf(
    await db.execute(sql`
      select c.table_name, c.column_name, c.data_type, c.is_nullable
        from information_schema.columns c
        join information_schema.tables t on t.table_name = c.table_name and t.table_schema = c.table_schema
       where c.table_schema = 'public' and t.table_type = 'BASE TABLE'`),
  ).map((r) => ({
    table: String(r.table_name),
    column: String(r.column_name),
    type: String(r.data_type),
    nullable: r.is_nullable === "YES",
  }))
  return { cols, tables: [...new Set(cols.map((c) => c.table))].sort() }
}

export async function loadDataGovernance() {
  const live = await liveSchema()
  const inventory = diffInventory(live.tables, codeTableNames())
  const fingerprint = schemaFingerprint(live.cols)

  let applied: AppliedMigration[] | null = null
  if (live.tables.includes("schema_migrations")) {
    applied = rowsOf(await db.execute(sql`select id, checksum from schema_migrations`)).map((r) => ({
      id: String(r.id),
      checksum: String(r.checksum),
    }))
  }
  const migrations = planMigrations(MIGRATION_REGISTRY, applied)

  const schedules = (vercelConfig as { crons?: { path: string; schedule: string }[] }).crons ?? []
  const cronRuns = await getRecentCronRuns(100)

  const retention = await getRetentionReport()

  const aiRows = rowsOf(
    await db.execute(sql`select week_ending, ai_analysis from weekly_reports order by week_ending`),
  ).map((r) => ({ weekEnding: String(r.week_ending).slice(0, 10), aiAnalysis: (r.ai_analysis as string | null) ?? null }))
  const aiCleanup = planAiErrorCleanup(aiRows)

  const pdfStats = rowsOf(
    await db.execute(sql`
      select count(*)::int as rows, count(pdf)::int as with_pdf,
             coalesce(sum(octet_length(pdf)), 0)::bigint as bytes
        from apprentice_payslips`),
  )[0]
  const deps = { ...(pkg as { dependencies?: Record<string, string> }).dependencies }
  const pointerColumnPresent = live.cols.some((c) => c.table === "apprentice_payslips" && c.column === "pdf_blob_pathname")
  const payslipStorage = {
    rows: Number(pdfStats?.rows ?? 0),
    withPdf: Number(pdfStats?.with_pdf ?? 0),
    bytes: Number(pdfStats?.bytes ?? 0),
    blobEnabled: payslipBlobEnabled(process.env),
    readiness: blobReadiness({ env: process.env, packageInstalled: Boolean(deps["@vercel/blob"]), pointerColumnPresent }),
    byteaColumns: live.cols.filter((c) => c.type === "bytea").map((c) => `${c.table}.${c.column}`),
  }

  return { fingerprint, inventory, migrations, schedules, cronRuns, retention, aiCleanup, payslipStorage }
}
