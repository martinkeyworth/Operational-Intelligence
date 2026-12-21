/**
 * Distribution record for leadership narratives. The board report is the
 * channel that distributes the COO narrative and CEO response; a Muse
 * submission for the same week is the Muse version of that narrative. Its
 * approval stays dated when it actually happened — distribution is shown
 * alongside it, never in place of it.
 */

export type NarrativeKind = "coo" | "ceo"

export type BoardReportRecord = {
  weekEnding: string
  reportSentAt: string | null
  cooNarrativeAt: string | null
  ceoResponseAt: string | null
  /** Board report emails logged as sent for this week. */
  recipients: number
}

export type NarrativeDistribution = {
  channel: "board-report"
  weekEnding: string
  distributedAt: string
  recipients: number
}

const londonFmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", ...opts }).format(new Date(iso))

export const londonDayMonth = (iso: string) => londonFmt(iso, { day: "numeric", month: "short" })
export const londonTime = (iso: string) => londonFmt(iso, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

/**
 * The narrative counts as distributed only when the board report for that week
 * was sent, the leader's input was saved before it went out, and at least one
 * board report email was logged as sent.
 */
export function narrativeDistribution(
  kind: NarrativeKind,
  weekEnding: string,
  report: BoardReportRecord | null | undefined,
): NarrativeDistribution | null {
  if (!report || report.weekEnding !== weekEnding || !report.reportSentAt) return null
  const inputAt = kind === "ceo" ? report.ceoResponseAt : report.cooNarrativeAt
  if (!inputAt || Date.parse(inputAt) > Date.parse(report.reportSentAt)) return null
  if (report.recipients < 1) return null
  return { channel: "board-report", weekEnding, distributedAt: report.reportSentAt, recipients: report.recipients }
}

export function distributionLine(dist: NarrativeDistribution, approvedAt: string | null): string {
  const sent = `Generated and distributed ${londonDayMonth(dist.distributedAt)} ${londonTime(dist.distributedAt)} via board report (${dist.recipients} ${dist.recipients === 1 ? "recipient" : "recipients"})`
  return approvedAt ? `${sent} · Muse submission approved ${londonDayMonth(approvedAt)}` : sent
}

/**
 * The note shown when a submission's fact pack no longer matches the current
 * one. The fact is kept; when the narrative was already distributed it says
 * the change does not affect what went out.
 */
export function factPackNote(opts: {
  submissionWeek: string
  submissionHash: string
  currentWeek: string
  currentHash: string
  distributed: boolean
}): string | null {
  if (opts.submissionWeek !== opts.currentWeek)
    return `Validated against the week ending ${opts.submissionWeek} fact pack; this page now shows week ending ${opts.currentWeek}.`
  if (opts.submissionHash === opts.currentHash) return null
  return opts.distributed
    ? "The fact pack has changed since this was validated. This does not affect the narrative already distributed in the board report."
    : "The fact pack has changed since this was validated. Consider exporting again."
}
