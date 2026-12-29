import "server-only"
import { randomUUID } from "node:crypto"
import { and, asc, desc, eq, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, siteConfirmations, sites, weeklyReports } from "@/lib/db/schema"
import { booksyWeeklyImports } from "@/lib/booksy/schema"
import { londonToday } from "@/lib/dates-shared"
import { decideImport, type ImportLine, type SiteBarber, type SiteWeekState } from "@/lib/booksy/import-shared"

export const BOOKSY_SCHEMA_PENDING =
  "Booksy imports aren't switched on yet: the booksy-weekly-import database migration hasn't been applied. Nothing was saved."
export const BOOKSY_PREVIEW_LOCK =
  "Imports are switched off on preview deployments because they share the live database. Nothing was saved."

const firstRow = (res: unknown): Record<string, unknown> | undefined =>
  (res as { rows?: Record<string, unknown>[] }).rows?.[0] ?? (res as Record<string, unknown>[])[0]

export async function booksyImportSchemaReady(): Promise<boolean> {
  try {
    const row = firstRow(await db.execute(sql`select to_regclass('public.booksy_weekly_imports') is not null as ok`))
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

export type SaveImportInput = {
  siteId: number
  weekEnding: string
  periodFrom: string
  periodTo: string
  businessName: string | null
  sourceFile: string | null
  occupancySource: "file" | "entered" | "none"
  lines: ImportLine[]
  user: { id: string; name: string }
}

/**
 * Replaces the previous unconfirmed import for this site + week. The confirmed
 * and locked checks run again inside the transaction, so a confirmation that
 * lands mid-import still wins.
 */
export async function saveImport(input: SaveImportInput): Promise<{ ok: true; replaced: number; written: number } | { ok: false; error: string }> {
  return db.transaction(async (tx) => {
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
    const decision = decideImport({
      state,
      weekEnding: input.weekEnding,
      todayIso: londonToday(),
      lines: input.lines,
      previousUnconfirmedRows: previous.length,
    })
    if (!decision.ok) return { ok: false as const, error: decision.message }

    await tx
      .delete(booksyWeeklyImports)
      .where(
        and(
          eq(booksyWeeklyImports.siteId, input.siteId),
          eq(booksyWeeklyImports.weekEnding, input.weekEnding),
          eq(booksyWeeklyImports.status, "unconfirmed"),
        ),
      )
    const importId = randomUUID()
    await tx.insert(booksyWeeklyImports).values(
      input.lines.map((l) => ({
        importId,
        siteId: input.siteId,
        weekEnding: input.weekEnding,
        periodFrom: input.periodFrom,
        periodTo: input.periodTo,
        businessName: input.businessName,
        staffName: l.staffName,
        barberId: l.barberId,
        completedServiceValuePence: l.completedServiceValuePence,
        completedCount: l.completedCount,
        cancelledCount: l.cancelledCount,
        noShowCount: l.noShowCount,
        otherCount: l.otherCount,
        booksyTotalRowPence: l.booksyTotalRowPence,
        visitMinutes: l.visitMinutes,
        workingMinutes: l.workingMinutes,
        status: "unconfirmed",
        sourceFile: input.sourceFile,
        occupancySource: input.occupancySource,
        importedByUserId: input.user.id,
        importedByName: input.user.name,
      })),
    )
    return { ok: true as const, replaced: previous.length, written: input.lines.length }
  })
}
