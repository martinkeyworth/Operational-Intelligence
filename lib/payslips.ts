import "server-only"
import { db } from "@/lib/db"
import { apprenticePayslips, barbers, payslipImportBatches, sites } from "@/lib/db/schema"
import { and, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm"
import type { AccessUser } from "@/lib/access-types"
import { canDownloadPayslipPdf, canManagePayslips, canViewPayslips, payslipSearchScope } from "@/lib/access-rules"
import { payslipSchemaReady } from "@/lib/payslip-schema"
import { choosePdfSource, payslipBlobEnabled } from "@/lib/payslip-storage-shared"
import { dedupeKey } from "@/lib/payslip-import-shared"

export type PayslipRow = {
  id: number
  barberId: number
  taxYear: string | null
  taxWeek: number | null
  payDate: string
  hours: number | null
  basicHours: number | null
  rate: number | null
  grossPay: number
  tax: number | null
  employeeNi: number | null
  ssp: number | null
  sspYtd: number | null
  pension: number | null
  pensionYtd: number | null
  totalDeductions: number | null
  netPay: number
  payMethod: string | null
  sourceFilename: string | null
  taxCode: string | null
  note: string | null
  pdfName: string | null
  hasPdf: boolean
  source: string
  importBatchId: number | null
  createdByName: string | null
  createdAt: string
  updatedByName: string | null
  updatedAt: string | null
}

const num = (v: string | null | undefined) => (v == null ? null : Number(v))

const LEGACY_COLS = {
  id: apprenticePayslips.id,
  barberId: apprenticePayslips.barberId,
  payDate: apprenticePayslips.payDate,
  hoursPaid: apprenticePayslips.hoursPaid,
  grossPay: apprenticePayslips.grossPay,
  sspPaid: apprenticePayslips.sspPaid,
  tax: apprenticePayslips.tax,
  employeeNi: apprenticePayslips.employeeNi,
  pension: apprenticePayslips.pension,
  netPay: apprenticePayslips.netPay,
  taxCode: apprenticePayslips.taxCode,
  note: apprenticePayslips.note,
  pdfName: apprenticePayslips.pdfName,
  pdfSize: apprenticePayslips.pdfSize,
  source: apprenticePayslips.source,
  createdByName: apprenticePayslips.createdByName,
  createdAt: apprenticePayslips.createdAt,
}

// Only selected once payslipSchemaReady() — the live DB may not have them.
const STAGE6_COLS = {
  ...LEGACY_COLS,
  taxYear: apprenticePayslips.taxYear,
  taxWeek: apprenticePayslips.taxWeek,
  basicHours: apprenticePayslips.basicHours,
  rate: apprenticePayslips.rate,
  sspYtd: apprenticePayslips.sspYtd,
  pensionYtd: apprenticePayslips.pensionYtd,
  totalDeductions: apprenticePayslips.totalDeductions,
  payMethod: apprenticePayslips.payMethod,
  sourceFilename: apprenticePayslips.sourceFilename,
  importBatchId: apprenticePayslips.importBatchId,
  updatedByName: apprenticePayslips.updatedByName,
  updatedAt: apprenticePayslips.updatedAt,
}

type RawRow = {
  id: number
  barberId: number
  payDate: string
  hoursPaid: string | null
  grossPay: string
  sspPaid: string | null
  tax: string | null
  employeeNi: string | null
  pension: string | null
  netPay: string
  taxCode: string | null
  note: string | null
  pdfName: string | null
  pdfSize: number | null
  source: string
  createdByName: string | null
  createdAt: Date
  taxYear?: string | null
  taxWeek?: number | null
  basicHours?: string | null
  rate?: string | null
  sspYtd?: string | null
  pensionYtd?: string | null
  totalDeductions?: string | null
  payMethod?: string | null
  sourceFilename?: string | null
  importBatchId?: number | null
  updatedByName?: string | null
  updatedAt?: Date | null
}

function toRow(r: RawRow): PayslipRow {
  return {
    id: r.id,
    barberId: r.barberId,
    taxYear: r.taxYear ?? null,
    taxWeek: r.taxWeek ?? null,
    payDate: r.payDate,
    hours: num(r.hoursPaid),
    basicHours: num(r.basicHours),
    rate: num(r.rate),
    grossPay: Number(r.grossPay),
    tax: num(r.tax),
    employeeNi: num(r.employeeNi),
    ssp: num(r.sspPaid),
    sspYtd: num(r.sspYtd),
    pension: num(r.pension),
    pensionYtd: num(r.pensionYtd),
    totalDeductions: num(r.totalDeductions),
    netPay: Number(r.netPay),
    payMethod: r.payMethod ?? null,
    sourceFilename: r.sourceFilename ?? null,
    taxCode: r.taxCode,
    note: r.note,
    pdfName: r.pdfName,
    hasPdf: (r.pdfSize ?? 0) > 0,
    source: r.source,
    importBatchId: r.importBatchId ?? null,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    updatedByName: r.updatedByName ?? null,
    updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
  }
}

/** Select payslips matching `where`, adapting to whether the stage 6 migration is live. */
async function selectPayslips(where: SQL | undefined, limit?: number): Promise<PayslipRow[]> {
  const ready = await payslipSchemaReady()
  if (ready) {
    const q = db
      .select(STAGE6_COLS)
      .from(apprenticePayslips)
      .where(and(isNull(apprenticePayslips.deletedAt), where))
      .orderBy(
        desc(apprenticePayslips.payDate),
        sql`${apprenticePayslips.taxYear} desc nulls last`,
        sql`${apprenticePayslips.taxWeek} desc nulls last`,
        desc(apprenticePayslips.id),
      )
    const rows = limit ? await q.limit(limit) : await q
    return rows.map(toRow)
  }
  const q = db
    .select(LEGACY_COLS)
    .from(apprenticePayslips)
    .where(where)
    .orderBy(desc(apprenticePayslips.payDate), desc(apprenticePayslips.id))
  const rows = limit ? await q.limit(limit) : await q
  return rows.map(toRow)
}

export async function getPayslipOwner(barberId: number) {
  const [row] = await db
    .select({
      id: barbers.id,
      userId: barbers.userId,
      isApprentice: barbers.isApprentice,
      name: barbers.name,
      active: barbers.active,
    })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  return row ?? null
}

/** Payslips for one person, newest first. Null when the viewer may not see them. */
export async function getPayslipsFor(user: AccessUser, barberId: number): Promise<PayslipRow[] | null> {
  const owner = await getPayslipOwner(barberId)
  if (!owner || !canViewPayslips(user, owner)) return null
  return selectPayslips(eq(apprenticePayslips.barberId, barberId))
}

/** One payslip plus its owner. Null for "missing", "deleted" and "not yours" alike. */
export async function getPayslipDetail(user: AccessUser, payslipId: number) {
  const [row] = await selectPayslips(eq(apprenticePayslips.id, payslipId), 1)
  if (!row) return null
  const owner = await getPayslipOwner(row.barberId)
  if (!owner || !canViewPayslips(user, owner)) return null
  return { payslip: row, owner }
}

/** The stored PDF, only for a viewer allowed to see that person's payslips. */
export async function getPayslipPdf(user: AccessUser | null, payslipId: number) {
  if (!user) return null
  const ready = await payslipSchemaReady()
  const [row] = await db
    .select({
      barberId: apprenticePayslips.barberId,
      pdf: apprenticePayslips.pdf,
      pdfName: apprenticePayslips.pdfName,
    })
    .from(apprenticePayslips)
    .where(
      ready
        ? and(eq(apprenticePayslips.id, payslipId), isNull(apprenticePayslips.deletedAt))
        : eq(apprenticePayslips.id, payslipId),
    )
  if (!row || !row.pdf) return null
  const owner = await getPayslipOwner(row.barberId)
  if (!owner || !canDownloadPayslipPdf(user, owner)) return null
  // Storage choice only after the permission check. Blob reads aren't wired
  // (no Blob store/package yet), so this always resolves to the bytea column.
  const source = choosePdfSource({
    blobEnabled: payslipBlobEnabled(process.env),
    blobConfigured: false,
    blobPathname: null,
    hasBytea: true,
  })
  if (source.kind !== "bytea") return null
  return { pdf: row.pdf, name: row.pdfName ?? `payslip-${payslipId}.pdf`, barberId: row.barberId }
}

/** The barber rows linked to this login (a person's "own" records). */
export async function getOwnBarberIds(userId: string): Promise<number[]> {
  const rows = await db.select({ id: barbers.id }).from(barbers).where(eq(barbers.userId, userId))
  return rows.map((r) => r.id)
}

export type PayslipSearchHit = PayslipRow & { employee: string; site: string | null }

const WEEK_RE = /^(?:w(?:ee)?k?\.?\s*)?(\d{1,2})$/i
const UK_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/

/**
 * Search payslips by employee, tax year, tax week ("12", "wk 12") or pay date
 * (2025-06-13, 13/06/2025). HR: everyone. A person: their own only. Anyone
 * else: an empty list, identical to "no matches", so existence never leaks.
 */
export async function searchPayslips(user: AccessUser | null, query: string, limit = 50): Promise<PayslipSearchHit[]> {
  if (!user) return []
  const own = await getOwnBarberIds(user.id)
  const scope = payslipSearchScope(user, own[0] ?? null)
  if (scope.kind === "none") return []

  const q = query.trim().slice(0, 60)
  const ready = await payslipSchemaReady()
  const conds: SQL[] = []
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const ors: (SQL | undefined)[] = [ilike(barbers.name, like), sql`${apprenticePayslips.payDate}::text ilike ${like}`]
    const uk = UK_DATE_RE.exec(q)
    if (uk) {
      const iso = `${uk[3]}-${uk[2].padStart(2, "0")}-${uk[1].padStart(2, "0")}`
      ors.push(eq(apprenticePayslips.payDate, iso))
    }
    if (ready) {
      ors.push(ilike(apprenticePayslips.taxYear, like))
      const wk = WEEK_RE.exec(q)
      if (wk) ors.push(eq(apprenticePayslips.taxWeek, Number(wk[1])))
    }
    conds.push(or(...ors)!)
  }
  if (scope.kind === "own") conds.push(inArray(apprenticePayslips.barberId, own))

  const where = conds.length ? and(...conds) : undefined
  const cols = ready ? STAGE6_COLS : LEGACY_COLS
  const base = db
    .select({ ...cols, employee: barbers.name, site: sites.name })
    .from(apprenticePayslips)
    .innerJoin(barbers, eq(barbers.id, apprenticePayslips.barberId))
    .leftJoin(sites, eq(sites.id, barbers.siteId))
  const rows = await (ready
    ? base.where(and(isNull(apprenticePayslips.deletedAt), where))
    : base.where(where)
  )
    .orderBy(desc(apprenticePayslips.payDate), desc(apprenticePayslips.id))
    .limit(limit)

  return rows.map((r) => ({ ...toRow(r as RawRow), employee: r.employee, site: r.site }))
}

/** Dedupe keys already on file (live rows only). Empty until the migration is applied. */
export async function getExistingPayslipKeys(barberIds?: number[]): Promise<Set<string>> {
  if (!(await payslipSchemaReady())) return new Set()
  const rows = await db
    .select({ b: apprenticePayslips.barberId, y: apprenticePayslips.taxYear, w: apprenticePayslips.taxWeek })
    .from(apprenticePayslips)
    .where(
      and(
        isNull(apprenticePayslips.deletedAt),
        barberIds?.length ? inArray(apprenticePayslips.barberId, barberIds) : undefined,
      ),
    )
  const out = new Set<string>()
  for (const r of rows) if (r.y && r.w != null) out.add(dedupeKey(r.b, r.y, r.w))
  return out
}

export type MatchablePerson = {
  id: number
  name: string
  site: string | null
  active: boolean
  isApprentice: boolean
  hasLogin: boolean
}

/** Every person record (active or not) HR can match import rows against. HR only. */
export async function getMatchablePeople(user: AccessUser): Promise<MatchablePerson[]> {
  if (!canManagePayslips(user)) return []
  const rows = await db
    .select({
      id: barbers.id,
      name: barbers.name,
      site: sites.name,
      active: barbers.active,
      isApprentice: barbers.isApprentice,
      userId: barbers.userId,
    })
    .from(barbers)
    .leftJoin(sites, eq(sites.id, barbers.siteId))
    .orderBy(barbers.name)
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    site: r.site,
    active: r.active,
    isApprentice: r.isApprentice,
    hasLogin: !!r.userId,
  }))
}

export type ImportBatchSummary = {
  id: number
  fileName: string
  headerCount: number | null
  createdCount: number
  duplicateCount: number
  errorCount: number
  status: string
  createdByName: string
  createdAt: string
  completedAt: string | null
  report: unknown
}

/** Recent import batches with their per-row report. HR only; empty until migrated. */
export async function getRecentImportBatches(user: AccessUser, limit = 10): Promise<ImportBatchSummary[]> {
  if (!canManagePayslips(user) || !(await payslipSchemaReady())) return []
  const rows = await db.select().from(payslipImportBatches).orderBy(desc(payslipImportBatches.id)).limit(limit)
  return rows.map((r) => ({
    id: r.id,
    fileName: r.fileName,
    headerCount: r.headerCount,
    createdCount: r.createdCount,
    duplicateCount: r.duplicateCount,
    errorCount: r.errorCount,
    status: r.status,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    report: r.report,
  }))
}
