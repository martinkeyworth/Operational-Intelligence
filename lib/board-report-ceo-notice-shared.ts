import {
  evaluateGeneration,
  type CloseItem,
  type PartialCloseAcceptance,
} from "@/lib/board-close-shared"
import { londonWallClock } from "@/lib/site-closures-shared"

/**
 * CEO notices while a week's board report is not generated (Martin, 1 Jan 2027).
 *
 * The cadence only asked the CEO for his response once collection was complete,
 * analysis had run and the COO narrative was in; every "blocked" escalation went
 * to the COO only. A week stuck in collection (w/e 26 Dec 2026) therefore never
 * emailed the CEO at all. From Saturday evening of the week-ending date, while
 * the report is unsent:
 *  - the CEO is asked for his response (if the normal chain hasn't asked yet), and
 *  - the CEO is sent a blocked notice naming every outstanding blocker.
 * Both repeat daily until the report goes out. Generation rules are unchanged.
 */

/**
 * Old unsent weeks closed for these notices only (Martin, 1 Jan 2027). Their
 * weekly_reports rows are untouched; they just never trigger a CEO notice.
 */
export const CEO_NOTICE_SUPERSEDED_WEEKS: ReadonlySet<string> = new Set([
  "2026-06-06",
  "2026-07-04",
  "2026-07-18",
])

/** The notices start with w/e 26 Dec 2026; earlier weeks never trigger them. */
export const CEO_NOTICE_FIRST_WEEK = "2026-12-26"

export function ceoNoticeApplies(weekEnding: string): boolean {
  return (
    weekEnding >= CEO_NOTICE_FIRST_WEEK && !CEO_NOTICE_SUPERSEDED_WEEKS.has(weekEnding)
  )
}

export const SATURDAY_EVENING = { hour: 20, minute: 30 } as const
export const CEO_NOTICE_REPEAT_MS = 24 * 60 * 60 * 1000
const TICK_SLACK_MS = 30 * 60 * 1000

export type CeoNoticeState = {
  /** Last time the CEO response request was sent by this notice path. */
  lastRequestAt?: string
  /** Last time the blocked notice was sent to the CEO. */
  lastBlockedAt?: string
}

export type CeoNoticeReport = {
  reportSentAt: Date | string | null
  analysisRunAt: Date | string | null
  cosminNarrativeAt: Date | string | null
  martinResponseAt: Date | string | null
  finalAnalysisAt: Date | string | null
}

export type BlockerItem = CloseItem & { detail?: string }

export function saturdayEveningReached(weekEnding: string, now: Date): boolean {
  const hh = String(SATURDAY_EVENING.hour).padStart(2, "0")
  const mm = String(SATURDAY_EVENING.minute).padStart(2, "0")
  return londonWallClock(now) >= `${weekEnding}T${hh}:${mm}`
}

function dueAgain(now: Date, lastIso: string | undefined): boolean {
  if (!lastIso) return true
  return now.getTime() - Date.parse(lastIso) >= CEO_NOTICE_REPEAT_MS - TICK_SLACK_MS
}

/** Everything still stopping this week's board report, in plain words. */
export function reportBlockers(input: {
  report: CeoNoticeReport
  outstanding: BlockerItem[]
  partialClose?: PartialCloseAcceptance | null
}): string[] {
  const { report } = input
  const gate = evaluateGeneration(input.outstanding, input.partialClose)
  const missing = [...gate.hardBlockers, ...gate.awaitingAcceptance] as BlockerItem[]
  const lines = missing.map(
    (i) => `Missing submission: ${i.label}${i.detail ? ` — ${i.detail}` : ""}`,
  )
  if (!report.analysisRunAt) {
    lines.push(
      missing.length
        ? "AI analysis not yet run (runs once the submissions are in)"
        : "AI analysis not yet run",
    )
  }
  if (!report.cosminNarrativeAt) lines.push("COO narrative (Cosmin) awaited")
  if (!report.martinResponseAt) lines.push("CEO response (Martin) awaited")
  if (
    lines.length === 0 &&
    !report.finalAnalysisAt
  ) {
    lines.push("Final AI wrap-up pending")
  }
  if (lines.length === 0) lines.push("Report ready but not yet sent")
  return lines
}

/** Short subject fragment, e.g. "5 submissions and CEO response (Martin)". */
export function blockedSubjectSummary(blockers: string[]): string {
  const submissions = blockers.filter((b) => b.startsWith("Missing submission")).length
  const parts: string[] = []
  if (submissions) parts.push(`${submissions} submission${submissions === 1 ? "" : "s"}`)
  if (blockers.includes("COO narrative (Cosmin) awaited")) parts.push("COO narrative (Cosmin)")
  if (blockers.includes("CEO response (Martin) awaited")) parts.push("CEO response (Martin)")
  if (parts.length === 0) return blockers[0] ?? "report"
  if (parts.length === 1) return parts[0]
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
}

export type CeoNoticePlan = {
  sendRequest: boolean
  sendBlocked: boolean
  blockers: string[]
}

/**
 * Decide which CEO emails are due this tick. `chainRequestedAt` is when the
 * normal cadence (stage 3) asked for the CEO response; once it has, the chain
 * owns the request and its own daily re-chase, so this path doesn't repeat it.
 */
export function planCeoNotices(input: {
  weekEnding: string
  now: Date
  report: CeoNoticeReport
  outstanding: BlockerItem[]
  partialClose?: PartialCloseAcceptance | null
  chainRequestedAt?: string
  state: CeoNoticeState
}): CeoNoticePlan {
  const none: CeoNoticePlan = { sendRequest: false, sendBlocked: false, blockers: [] }
  if (input.report.reportSentAt) return none
  if (!ceoNoticeApplies(input.weekEnding)) return none
  if (!saturdayEveningReached(input.weekEnding, input.now)) return none
  const blockers = reportBlockers(input)
  const sendRequest =
    !input.report.martinResponseAt &&
    !input.chainRequestedAt &&
    dueAgain(input.now, input.state.lastRequestAt)
  const sendBlocked = dueAgain(input.now, input.state.lastBlockedAt)
  return { sendRequest, sendBlocked, blockers }
}
