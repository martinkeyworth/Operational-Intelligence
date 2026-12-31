import "server-only"
import { randomUUID } from "node:crypto"
import { and, asc, desc, eq, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, siteConfirmations, sites, weeklyReports } from "@/lib/db/schema"
import { booksyCarriedAppointments, booksyFeedDeliveries, booksyWeeklyImports } from "@/lib/booksy/schema"
import { londonToday } from "@/lib/dates-shared"
import {
  decideImport,
  mergeCarriedRows,
  type CarriedRow,
  type ImportLine,
  type ImportMode,
  type OutOfWeekRow,
  type SiteBarber,
  type SiteWeekState,
} from "@/lib/booksy/import-shared"

export const BOOKSY_SCHEMA_PENDING =
  "Booksy imports aren't switched on yet: the booksy-weekly-import database migration hasn't been applied. Nothing was saved."
export const BOOKSY_PREVIEW_LOCK =
  "Imports are switched off on preview deployments because they share the live database. Nothing was saved."

const firstRow = (res: unknown): Record<string, unknown> | undefined =>
  (res as { rows?: Record<string, unknown>[] }).rows?.[0] ?? (res as Record<string, unknown>[])[0]

/** Ready only when every table and column this build writes exists. */
export async function booksyImportSchemaReady(): Promise<boolean> {
  try {
    const row = firstRow(
      await db.execute(sql`
        select
          to_regclass('public.booksy_weekly_imports') is not null
          and to_regclass('public.booksy_carried_appointments') is not null
          and to_regclass('public.booksy_feed_deliveries') is not null
          and exists (
            select 1 from information_schema.columns
            where table_schema = 'public' and table_name = 'booksy_weekly_imports' and column_name = 'occupancy_percent'
          ) as ok`),
    )
    return row?.ok === true
  } catch (e) {
    console.error("[booksy-import] schema readiness check failed", e)
    return false
  }
}

/** Why an import must not be saved right now, or null when it may. */
export async function booksyImportWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV === "preview") return BOOKSY_PREVIEW_LOCK
  if (!(await booksyImportSchemaReady())) return BOOKSY_SCHEMA_PENDING
  return null
}

export async function loadImportSites(): Promise<{ id: number; name: string }[]> {
  return db.select({ id: sites.id, name: sites.name }).from(sites).orderBy(asc(sites.id))
}

export async function loadSiteBarbers(siteId: number): Promise<SiteBarber[]> {
  return db
    .select({ id: barbers.id, name: barbers.name })
    .from(barbers)
    .where(and(eq(barbers.siteId, siteId), eq(barbers.active, true)))
}

type Executor = Pick<typeof db, "select">

/** Confirmed = the site manager's weekly confirmation; locked = the week's board report has been sent. */
export async function loadSiteWeekState(siteId: number, weekEnding: string, ex: Executor = db): Promise<SiteWeekState> {
  const [conf] = await ex
    .select({ id: siteConfirmations.id })
    .from(siteConfirmations)
    .where(and(eq(siteConfirmations.siteId, siteId), eq(siteConfirmations.weekEnding, weekEnding), eq(siteConfirmations.confirmed, true)))
    .limit(1)
  const [report] = await ex
    .select({ sentAt: weeklyReports.reportSentAt })
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, weekEnding))
    .limit(1)
  return { confirmed: !!conf, locked: !!report?.sentAt }
}

export type SavedImportRow = typeof booksyWeeklyImports.$inferSelect

export async function loadSiteWeekImport(siteId: number, weekEnding: string): Promise<SavedImportRow[]> {
  if (!(await booksyImportSchemaReady())) return []
  return db
    .select()
    .from(booksyWeeklyImports)
    .where(and(eq(booksyWeeklyImports.siteId, siteId), eq(booksyWeeklyImports.weekEnding, weekEnding)))
    .orderBy(asc(booksyWeeklyImports.staffName))
}

export async function loadRecentImports(limit = 40): Promise<SavedImportRow[]> {
  if (!(await booksyImportSchemaReady())) return []
  return db.select().from(booksyWeeklyImports).orderBy(desc(booksyWeeklyImports.importedAt), asc(booksyWeeklyImports.staffName)).limit(limit)
}

/** Appointments carried into this site + week from an earlier file. */
export async function loadCarriedRows(siteId: number, weekEnding: string, ex: Executor = db): Promise<CarriedRow[]> {
  const rows = await ex
    .select()
    .from(booksyCarriedAppointments)
    .where(and(eq(booksyCarriedAppointments.siteId, siteId), eq(booksyCarriedAppointments.weekEnding, weekEnding)))
  return rows.map((r) => ({
    staffName: r.staffName,
    bookingId: r.bookingId,
    date: r.appointmentDate,
    service: r.service,
    status: r.status as CarriedRow["status"],
    serviceValuePence: r.serviceValuePence,
    addonsPence: r.addonsPence,
    weekEnding: r.weekEnding,
  }))
}

/** Same appointment from a later re-send → same key, so it is stored once. */
export const carriedBookingKey = (r: OutOfWeekRow) =>
  r.bookingId ? `id:${r.bookingId}` : `row:${r.date}|${r.time ?? ""}|${r.staffName.toLowerCase()}|${r.service ?? ""}`

export type SaveImportInput = {
  siteId: number
  weekEnding: string
  periodFrom: string
  periodTo: string
  businessName: string | null
  sourceFile: string | null
  occupancySource: "file" | "entered" | "feed" | "none"
  lines: ImportLine[]
  /** Rows dated in another app week (Booksy's Sunday), stored for that week. */
  outOfWeek: OutOfWeekRow[]
  /** Booking IDs present in this file, so carried rows are never counted twice. */
  bookingIdsInFile: Set<string>
  barbers: SiteBarber[]
  mode: ImportMode
  user: { id: string; name: string }
}

export type SaveImportResult =
  | { ok: true; importId: string; replaced: number; written: number; carriedIn: number; carriedOut: number }
  | { ok: false; reason: string; error: string }

/**
 * Writes the import as UNCONFIRMED. Manual: replaces the previous unconfirmed
 * import for this site + week. Feed: skips when this site + week already has an
 * import. The confirmed and locked checks run again inside the transaction, so
 * a confirmation that lands mid-import still wins. Nothing here confirms a week.
 */
export async function saveImport(input: SaveImportInput): Promise<SaveImportResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`booksy:${input.siteId}:${input.weekEnding}`}))`)
    const state = await loadSiteWeekState(input.siteId, input.weekEnding, tx)
    const previous = await tx
      .select({ id: booksyWeeklyImports.id })
      .from(booksyWeeklyImports)
      .where(
        and(
          eq(booksyWeeklyImports.siteId, input.siteId),
          eq(booksyWeeklyImports.weekEnding, input.weekEnding),
          eq(booksyWeeklyImports.status, "unconfirmed"),
        ),
      )
    const carried = await loadCarriedRows(input.siteId, input.weekEnding, tx)
    const lines = mergeCarriedRows(input.lines, carried, input.bookingIdsInFile, input.barbers)
    const decision = decideImport({
      state,
      weekEnding: input.weekEnding,
      todayIso: londonToday(),
      lines,
      previousUnconfirmedRows: previous.length,
      mode: input.mode,
    })
    if (!decision.ok) return { ok: false as const, reason: decision.reason, error: decision.message }

    if (input.mode === "manual") {
      await tx
        .delete(booksyWeeklyImports)
        .where(
          and(
            eq(booksyWeeklyImports.siteId, input.siteId),
            eq(booksyWeeklyImports.weekEnding, input.weekEnding),
            eq(booksyWeeklyImports.status, "unconfirmed"),
          ),
        )
    }
    const importId = randomUUID()
    await tx.insert(booksyWeeklyImports).values(
      lines.map((l) => ({
        importId,
        siteId: input.siteId,
        weekEnding: input.weekEnding,
        periodFrom: input.periodFrom,
        periodTo: input.periodTo,
        businessName: input.businessName,
        staffName: l.staffName,
        barberId: l.barberId,
        completedServiceValuePence: l.completedServiceValuePence,
        completedAddonsPence: l.completedAddonsPence,
        completedCount: l.completedCount,
        cancelledCount: l.cancelledCount,
        noShowCount: l.noShowCount,
        otherCount: l.otherCount,
        booksyTotalRowPence: l.booksyTotalRowPence,
        booksyTotalRowAddonsPence: l.booksyTotalRowAddonsPence,
        visitMinutes: l.visitMinutes,
        workingMinutes: l.workingMinutes,
        occupancyPercent: l.occupancyPercent === null ? null : String(l.occupancyPercent),
        carriedInCount: l.carriedInCount,
        status: "unconfirmed",
        source: input.mode,
        sourceFile: input.sourceFile,
        occupancySource: input.occupancySource,
        importedByUserId: input.user.id,
        importedByName: input.user.name,
      })),
    )
    if (input.outOfWeek.length > 0) {
      await tx
        .insert(booksyCarriedAppointments)
        .values(
          input.outOfWeek.map((r) => ({
            siteId: input.siteId,
            weekEnding: r.weekEnding,
            appointmentDate: r.date,
            bookingKey: carriedBookingKey(r),
            bookingId: r.bookingId,
            staffName: r.staffName,
            service: r.service,
            status: r.status,
            serviceValuePence: Math.max(0, r.serviceValuePence),
            addonsPence: Math.max(0, r.addonsPence),
            fromImportId: importId,
            fromPeriodFrom: input.periodFrom,
            fromPeriodTo: input.periodTo,
          })),
        )
        .onConflictDoNothing()
    }
    return {
      ok: true as const,
      importId,
      replaced: input.mode === "manual" ? previous.length : 0,
      written: lines.length,
      carriedIn: lines.reduce((n, l) => n + l.carriedInCount, 0),
      carriedOut: input.outOfWeek.length,
    }
  })
}

/** Append-only audit of each automatic-feed delivery. */
export async function recordFeedDelivery(row: {
  siteId: number | null
  weekEnding: string | null
  bodySha256: string
  result: "stored" | "duplicate" | "refused"
  detail: string | null
  importId: string | null
}): Promise<void> {
  try {
    await db.insert(booksyFeedDeliveries).values(row)
  } catch (e) {
    console.error("[booksy-feed] delivery audit write failed", e)
  }
}
