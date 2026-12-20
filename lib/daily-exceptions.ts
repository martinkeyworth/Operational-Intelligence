import "server-only"
import { and, count, eq, gte, lte } from "drizzle-orm"
import { db } from "@/lib/db"
import { FAILED_EMAIL_WINDOW_HOURS, failedEmailLine, summariseFailedEmails, type FailedEmailSummary } from "@/lib/email-failures-shared"
import {
  barbers,
  dailyTakings,
  emailLog,
  governanceMeetings,
  hrComplianceIssues,
  leaveRequests,
  sites,
} from "@/lib/db/schema"
import { OWNER_EMAILS } from "@/lib/access-types"
import { emailShell, sendEmail } from "@/lib/email"
import { appUrl } from "@/lib/hr-notify"
import { logGovernanceEvent } from "@/lib/raid-enforcement"

export const DAILY_EXCEPTION_FORUM = "daily-exception"

function londonIso(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now)
}
function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)

export type ExceptionSection = { title: string; lines: string[] }

/**
 * The daily exception check. Looks at yesterday's facts only (missing
 * takings, sickness, high-severity HR/pay issues, wage reconciliation gaps),
 * writes them to a governance_meetings row so every day's check is
 * auditable, and emails the owners the same day when anything is found.
 * Idempotent per day: a second run updates the same row and does not resend.
 */
export async function runDailyExceptionCheck(now = new Date()) {
  const today = londonIso(now)
  const yesterday = addDays(today, -1)

  const [activeBarbers, takings, sickness, highIssues] = await Promise.all([
    db
      .select({ id: barbers.id, name: barbers.name, siteName: sites.name })
      .from(barbers)
      .leftJoin(sites, eq(sites.id, barbers.siteId))
      .where(eq(barbers.active, true)),
    db.select({ barberId: dailyTakings.barberId }).from(dailyTakings).where(eq(dailyTakings.date, yesterday)),
    db
      .select({ barberId: leaveRequests.barberId, kind: leaveRequests.kind, status: leaveRequests.status })
      .from(leaveRequests)
      .where(and(lte(leaveRequests.startDate, yesterday), gte(leaveRequests.endDate, yesterday))),
    db
      .select({ id: hrComplianceIssues.id, title: hrComplianceIssues.title, barberId: hrComplianceIssues.barberId })
      .from(hrComplianceIssues)
      .where(and(eq(hrComplianceIssues.status, "open"), eq(hrComplianceIssues.severity, "high"))),
  ])

  const off = new Set(
    sickness.filter((l) => !["Declined", "Cancelled"].includes(l.status)).map((l) => l.barberId),
  )
  const entered = new Set(takings.map((t) => t.barberId))
  const nameOf = new Map(activeBarbers.map((b) => [b.id, `${b.name}${b.siteName ? ` (${b.siteName})` : ""}`]))

  const missingTakings = activeBarbers.filter((b) => !entered.has(b.id) && !off.has(b.id))
  const sick = sickness.filter((l) => l.kind === "sickness" && !["Declined", "Cancelled"].includes(l.status))

  let reconciliationLines: string[] = []
  try {
    const { getWageReconciliation } = await import("@/lib/compliance")
    const r = await getWageReconciliation()
    reconciliationLines = [
      ...r.missingIssue.map((m) => `${m.name} w/e ${m.weekEnding}: owed in Wages but no open compliance issue`),
      ...r.orphanIssues.map((o) => `Issue #${o.id} "${o.title}" is open but Wages shows nothing owed`),
    ]
  } catch (err) {
    reconciliationLines = [`Reconciliation could not run: ${(err as Error).message}`]
  }

  const sections: ExceptionSection[] = [
    {
      title: `No takings recorded for ${yesterday} (not on leave/sick)`,
      lines: missingTakings.map((b) => nameOf.get(b.id) ?? `#${b.id}`),
    },
    {
      title: `Sickness absence on ${yesterday}`,
      lines: sick.map((l) => nameOf.get(l.barberId) ?? `#${l.barberId}`),
    },
    {
      title: "Open high-severity HR / pay issues",
      lines: highIssues.map((i) => `${nameOf.get(i.barberId) ?? `#${i.barberId}`}: ${i.title}`),
    },
    { title: "Wages ↔ Compliance reconciliation gaps", lines: reconciliationLines },
  ]
  const exceptionCount = sections.reduce((s, x) => s + x.lines.length, 0)

  let failedEmails: FailedEmailSummary = { total: 0, byKind: [] }
  let failedEmailText: string
  try {
    const rows = await db
      .select({ kind: emailLog.kind, count: count() })
      .from(emailLog)
      .where(and(eq(emailLog.status, "failed"), gte(emailLog.createdAt, new Date(now.getTime() - FAILED_EMAIL_WINDOW_HOURS * 3600000))))
      .groupBy(emailLog.kind)
    failedEmails = summariseFailedEmails(rows)
    failedEmailText = failedEmailLine(failedEmails)
  } catch (err) {
    failedEmailText = `Failed emails in the last ${FAILED_EMAIL_WINDOW_HOURS} hours: could not be counted (${(err as Error).message})`
  }

  const minutes = [
    ...sections.map((s) => `${s.title}: ${s.lines.length}${s.lines.length ? `\n- ${s.lines.join("\n- ")}` : ""}`),
    failedEmailText,
  ].join("\n\n")

  const [existing] = await db
    .select()
    .from(governanceMeetings)
    .where(and(eq(governanceMeetings.forum, DAILY_EXCEPTION_FORUM), eq(governanceMeetings.heldOn, today)))
    .limit(1)

  const agenda = `Automated daily exception check for ${yesterday}`
  let meetingId: number
  if (existing) {
    await db
      .update(governanceMeetings)
      .set({ minutes, agenda, updatedAt: new Date() })
      .where(eq(governanceMeetings.id, existing.id))
    meetingId = existing.id
  } else {
    const [row] = await db
      .insert(governanceMeetings)
      .values({
        forum: DAILY_EXCEPTION_FORUM,
        heldOn: today,
        agenda,
        attendees: "System",
        minutes,
        // A clean day needs no review; a day with exceptions stays open until
        // a leader records what was done about them.
        completed: exceptionCount === 0,
        recordedByName: "System",
      })
      .returning({ id: governanceMeetings.id })
    meetingId = row.id
  }

  let emailed = false
  // Failed emails also trigger the digest, so delivery failures are never silent.
  if ((exceptionCount > 0 || failedEmails.total > 0) && !existing) {
    const body = sections
      .filter((s) => s.lines.length)
      .map(
        (s) =>
          `<h3 style="margin:16px 0 6px;font-size:14px">${esc(s.title)} (${s.lines.length})</h3><ul style="margin:0;padding-left:18px">${s.lines
            .map((l) => `<li>${esc(l)}</li>`)
            .join("")}</ul>`,
      )
      .join("")
    const html = emailShell(
      `Daily exceptions: ${exceptionCount}`,
      `${body}<h3 style="margin:16px 0 6px;font-size:14px">Email delivery</h3><p style="margin:0">${esc(failedEmailText)}</p><p style="margin-top:16px"><a href="${appUrl(`/governance?tab=cadence`)}">Record what was done</a></p>`,
    )
    const results = await Promise.all(
      OWNER_EMAILS.map((to) =>
        sendEmail({ to, subject: `Daily exceptions (${exceptionCount}) – ${yesterday}`, html, kind: "daily_exceptions" }),
      ),
    )
    emailed = results.some((r) => r.ok)
  }

  await logGovernanceEvent({
    entity: "meeting",
    entityId: meetingId,
    action: "daily-exception-check",
    summary: `Daily exception check for ${yesterday}: ${exceptionCount} exception(s)${emailed ? ", owners emailed" : ""}`,
  })

  return { date: yesterday, exceptionCount, meetingId, emailed, sections: sections.map((s) => ({ title: s.title, count: s.lines.length })) }
}
