import "server-only"
import { and, desc, eq, gte, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  actions,
  barbers,
  governanceMeetings,
  siteConfirmations,
  siteStandardsChecks,
  sites,
  weeklyTakings,
} from "@/lib/db/schema"
import { forumEvidence, type ForumEvidence, type MeetingRecord, type StandardsAnswers } from "@/lib/governance-shared"
import { isOpenStatus } from "@/lib/raid-enforcement-shared"

import { londonToday } from "@/lib/dates-shared"
import { FULL_STATUS, targetStatusesForWeek } from "@/lib/apprentice-target"
import { effectiveWeeklyTarget } from "@/lib/apprentice-target-shared"

export async function getForumEvidence(): Promise<ForumEvidence[]> {
  const since = new Date(Date.now() - 200 * 86400000).toISOString().slice(0, 10)
  const rows = await db
    .select()
    .from(governanceMeetings)
    .where(gte(governanceMeetings.heldOn, since))
    .orderBy(desc(governanceMeetings.heldOn))
  const meetings: MeetingRecord[] = rows.map((r) => ({
    id: r.id,
    forum: r.forum,
    heldOn: String(r.heldOn),
    agenda: r.agenda,
    attendees: r.attendees,
    minutes: r.minutes,
    actionsOut: r.actionsOut,
    completed: r.completed,
    recordedByName: r.recordedByName,
  }))
  return forumEvidence(meetings, londonToday())
}

export async function getStandardsCheck(siteId: number, weekEnding: string) {
  const [row] = await db
    .select()
    .from(siteStandardsChecks)
    .where(and(eq(siteStandardsChecks.siteId, siteId), eq(siteStandardsChecks.weekEnding, weekEnding)))
  return row
    ? {
        items: row.items as StandardsAnswers,
        failedCount: row.failedCount,
        submittedByName: row.submittedByName,
        submittedAt: row.submittedAt.toISOString(),
      }
    : null
}

/**
 * Per-site assurance for one week. Submission facts (takings in, site
 * confirmed, standards check done) are kept in their own columns and never
 * combined with outcome facts (takings vs target, failed standards, overdue
 * actions), so "everything submitted" can never read as "everything fine".
 */
export type SiteAssurance = {
  siteId: number
  siteName: string
  activeBarbers: number
  takingsSubmitted: number
  siteConfirmed: boolean
  standardsSubmitted: boolean
  standardsFailed: number | null
  takingsTotal: number
  weeklyTarget: number
  /** Takings minus target (negative = under target). */
  varianceToTarget: number
  overdueActions: number
}

export async function getAssurance(weekEnding: string): Promise<SiteAssurance[]> {
  const today = londonToday()
  const [siteRows, barberRows, takings, confirms, checks, openActions] = await Promise.all([
    db.select({ id: sites.id, name: sites.name }).from(sites),
    db
      .select({ id: barbers.id, siteId: barbers.siteId, target: barbers.targetWeekly })
      .from(barbers)
      .where(eq(barbers.active, true)),
    db
      .select({ siteId: weeklyTakings.siteId, barberId: weeklyTakings.barberId, total: weeklyTakings.total })
      .from(weeklyTakings)
      .where(eq(weeklyTakings.weekEnding, weekEnding)),
    db
      .select({ siteId: siteConfirmations.siteId, confirmed: siteConfirmations.confirmed })
      .from(siteConfirmations)
      .where(eq(siteConfirmations.weekEnding, weekEnding)),
    db
      .select({ siteId: siteStandardsChecks.siteId, failed: siteStandardsChecks.failedCount })
      .from(siteStandardsChecks)
      .where(eq(siteStandardsChecks.weekEnding, weekEnding)),
    db
      .select({ siteId: actions.siteId, status: actions.status, dueDate: actions.dueDate })
      .from(actions)
      .where(inArray(actions.status, ["Open", "In Progress"])),
  ])

  const statuses = await targetStatusesForWeek(weekEnding)

  return siteRows
    .map((s) => {
      const team = barberRows.filter((b) => b.siteId === s.id)
      const teamIds = new Set(team.map((b) => b.id))
      const tk = takings.filter((t) => t.siteId === s.id)
      const check = checks.find((c) => c.siteId === s.id)
      const total = tk.reduce((sum, t) => sum + Number(t.total), 0)
      const target = team.reduce(
        (sum, b) => sum + effectiveWeeklyTarget(Number(b.target), statuses.get(b.id) ?? FULL_STATUS),
        0,
      )
      return {
        siteId: s.id,
        siteName: s.name,
        activeBarbers: team.length,
        takingsSubmitted: tk.filter((t) => teamIds.has(t.barberId)).length,
        siteConfirmed: confirms.some((c) => c.siteId === s.id && c.confirmed),
        standardsSubmitted: !!check,
        standardsFailed: check ? check.failed : null,
        takingsTotal: Math.round(total * 100) / 100,
        weeklyTarget: Math.round(target * 100) / 100,
        varianceToTarget: Math.round((total - target) * 100) / 100,
        overdueActions: openActions.filter(
          (a) => a.siteId === s.id && isOpenStatus(a.status) && a.dueDate && String(a.dueDate) < today,
        ).length,
      }
    })
    .filter((s) => s.activeBarbers > 0 || s.standardsSubmitted)
    .sort((a, b) => a.siteName.localeCompare(b.siteName))
}
