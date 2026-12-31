import "server-only"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { weeklyReports } from "@/lib/db/schema"
import { getSubmissionStatus } from "@/lib/submissions"
import {
  evaluateGeneration,
  missingBoardReportException,
  type GenerationGate,
  type MissingReportException,
  type PartialCloseAcceptance,
} from "@/lib/board-close-shared"

export type BoardCloseView = {
  weekEnding: string
  reportSentAt: string | null
  exception: MissingReportException | null
  gate: GenerationGate
  acceptance: PartialCloseAcceptance | null
  /** Site weeks the COO confirmed with exceptions: they feed the close but
   *  always carry the red flag until the site manager confirms. */
  exceptionFlags: { key: string; label: string; detail: string }[]
}

/** Read-only: the week's close state for the leadership view. */
export async function loadBoardClose(weekEnding: string, now = new Date()): Promise<BoardCloseView> {
  const [report] = await db
    .select({ reportSentAt: weeklyReports.reportSentAt, cadenceState: weeklyReports.cadenceState })
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, weekEnding))
  const acceptance =
    ((report?.cadenceState as { partialClose?: PartialCloseAcceptance } | null)?.partialClose as
      | PartialCloseAcceptance
      | undefined) ?? null
  const status = await getSubmissionStatus(weekEnding)
  const reportSentAt = report?.reportSentAt ? new Date(report.reportSentAt).toISOString() : null
  return {
    weekEnding,
    reportSentAt,
    exception: missingBoardReportException({
      weekEnding,
      reportSentAt,
      outstanding: status.outstanding,
      acceptance,
      now,
    }),
    gate: evaluateGeneration(status.outstanding, acceptance),
    acceptance,
    exceptionFlags: status.exceptionFlags.map((i) => ({ key: i.key, label: i.label, detail: i.detail })),
  }
}
