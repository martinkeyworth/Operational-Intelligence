import "server-only"
import { and, eq, inArray, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { emailLog, weeklyReports } from "@/lib/db/schema"
import type { BoardReportRecord } from "@/lib/muse/distribution-shared"

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null)

/** Read-only: board report send records for the given weeks. */
export async function loadBoardReportRecords(weeks: string[]): Promise<Map<string, BoardReportRecord>> {
  const unique = Array.from(new Set(weeks))
  const out = new Map<string, BoardReportRecord>()
  if (unique.length === 0) return out
  const [reports, sends] = await Promise.all([
    db
      .select({
        weekEnding: weeklyReports.weekEnding,
        reportSentAt: weeklyReports.reportSentAt,
        cooNarrativeAt: weeklyReports.cosminNarrativeAt,
        ceoResponseAt: weeklyReports.martinResponseAt,
      })
      .from(weeklyReports)
      .where(inArray(weeklyReports.weekEnding, unique)),
    db
      .select({ weekEnding: emailLog.weekEnding, n: sql<number>`count(*)::int` })
      .from(emailLog)
      .where(and(eq(emailLog.kind, "board_report"), eq(emailLog.status, "sent"), inArray(emailLog.weekEnding, unique)))
      .groupBy(emailLog.weekEnding),
  ])
  const counts = new Map(sends.map((s) => [String(s.weekEnding), Number(s.n)]))
  for (const r of reports) {
    const week = String(r.weekEnding)
    out.set(week, {
      weekEnding: week,
      reportSentAt: iso(r.reportSentAt),
      cooNarrativeAt: iso(r.cooNarrativeAt),
      ceoResponseAt: iso(r.ceoResponseAt),
      recipients: counts.get(week) ?? 0,
    })
  }
  return out
}
