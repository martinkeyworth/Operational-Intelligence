import "server-only"
import { db } from "@/lib/db"
import {
  decisions,
  recruitmentCandidates,
  trainingLearners,
  activityLog,
  actions,
  sites,
  user as userTable,
} from "@/lib/db/schema"
import { and, desc, eq } from "drizzle-orm"
import { computeAutoRag } from "@/lib/data"
import { normalizeSiteName } from "@/lib/brands"
import {
  ACTIVITY_TYPES,
  RECRUITMENT_STAGES,
  TRAINING_STAGES,
  type ActivityRow,
  type ActivitySummary,
  type DecisionRow,
  type FunnelStageStat,
  type RecruitmentCandidateRow,
  type RecruitmentFunnel,
  type SiteOption,
  type TrainingFunnel,
  type TrainingLearnerRow,
} from "@/lib/registers-types"

// Re-export client-safe types/constants so existing server-side imports of
// "@/lib/registers" keep working.
export {
  ACTIVITY_TYPES,
  RECRUITMENT_STAGES,
  TRAINING_STAGES,
} from "@/lib/registers-types"
export type {
  ActivityRow,
  ActivitySummary,
  DecisionRow,
  FunnelStageStat,
  RecruitmentCandidateRow,
  RecruitmentFunnel,
  RecruitmentStage,
  SiteOption,
  TrainingFunnel,
  TrainingLearnerRow,
  TrainingStage,
} from "@/lib/registers-types"

export async function getSiteOptions(): Promise<SiteOption[]> {
  const rows = await db
    .select({ id: sites.id, name: sites.name })
    .from(sites)
    .orderBy(sites.name)
  return rows.map((r) => ({ ...r, name: normalizeSiteName(r.name) }))
}

/**
 * Render-safe auto-escalation sweep (no cache revalidation, so it can run
 * during a Server Component render). Escalates open, not-yet-escalated actions
 * that are overdue by 7+ days OR have been red and open for 2+ weeks.
 * Returns the number of actions escalated. The server-action wrapper in
 * app/actions/registers.ts handles revalidation for explicit invocations.
 */
export async function sweepAutoEscalations(): Promise<number> {
  const now = new Date()
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86400000)
    .toISOString()
    .slice(0, 10)
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 86400000)

  const open = await db
    .select()
    .from(actions)
    .where(and(eq(actions.status, "Open"), eq(actions.escalated, false)))

  let escalated = 0
  for (const a of open) {
    let reason: string | null = null
    // Effective RAG: respects the manual pin, otherwise auto-calculates from
    // age, priority, KPI flag and the 5x5 (Strategy) rule.
    const effectiveRag = computeAutoRag({
      status: a.status,
      priority: a.priority,
      functionArea: a.functionArea,
      dueDate: a.dueDate ? String(a.dueDate) : null,
      createdAt: a.createdAt,
      ragOverride: a.ragOverride,
      now,
    })
    if (a.dueDate && String(a.dueDate) <= sevenDaysAgo) {
      reason = "Overdue by 7+ days"
    } else if (
      effectiveRag === "red" &&
      a.createdAt &&
      a.createdAt <= fourteenDaysAgo
    ) {
      reason = "Off target for 2+ weeks without resolution"
    }
    if (reason) {
      await db
        .update(actions)
        .set({
          escalated: true,
          autoEscalated: true,
          escalatedAt: now,
          escalationReason: reason,
        })
        .where(eq(actions.id, a.id))
      escalated++
    }
  }
  return escalated
}

// ---------------------------------------------------------------------------
// Decision Register — completes RAID (the "D"). What was decided, by whom,
// when and why.
// ---------------------------------------------------------------------------

export async function getDecisions(): Promise<DecisionRow[]> {
  const siteRows = (await db.select({ id: sites.id, name: sites.name }).from(sites)).map((s) => ({ id: s.id, name: normalizeSiteName(s.name) }))
  const rows = await db.select().from(decisions).orderBy(desc(decisions.decidedOn))
  return rows.map((d) => ({
    id: d.id,
    title: d.title,
    context: d.context,
    decision: d.decision,
    rationale: d.rationale,
    functionArea: d.functionArea,
    siteName: d.siteId ? (normalizeSiteName(siteRows.find((s) => s.id === d.siteId)?.name) ?? null) : null,
    decidedBy: d.decidedBy,
    status: d.status,
    reviewDate: d.reviewDate ? String(d.reviewDate) : null,
    decidedOn: String(d.decidedOn),
  }))
}

// ---------------------------------------------------------------------------
// Recruitment funnel — Contacted -> Interview -> Offer -> Hired.
// ---------------------------------------------------------------------------

function reachedStageIndex(stage: string, stages: readonly string[]): number {
  const i = stages.indexOf(stage)
  return i < 0 ? 0 : i
}

export async function getRecruitmentFunnel(): Promise<RecruitmentFunnel> {
  const siteRows = (await db.select({ id: sites.id, name: sites.name }).from(sites)).map((s) => ({ id: s.id, name: normalizeSiteName(s.name) }))
  const userRows = await db
    .select({ id: userTable.id, name: userTable.name })
    .from(userTable)
  const rows = await db
    .select()
    .from(recruitmentCandidates)
    .orderBy(desc(recruitmentCandidates.contactedOn))

  const candidates: RecruitmentCandidateRow[] = rows.map((c) => ({
    id: c.id,
    name: c.name,
    role: c.role,
    siteName: c.siteId ? (normalizeSiteName(siteRows.find((s) => s.id === c.siteId)?.name) ?? null) : null,
    source: c.source,
    stage: c.stage,
    status: c.status,
    ownerName: c.ownerUserId
      ? (userRows.find((u) => u.id === c.ownerUserId)?.name ?? null)
      : null,
    contactedOn: String(c.contactedOn),
    interviewOn: c.interviewOn ? String(c.interviewOn) : null,
    offerOn: c.offerOn ? String(c.offerOn) : null,
    hiredOn: c.hiredOn ? String(c.hiredOn) : null,
    lastFollowUpOn: c.lastFollowUpOn ? String(c.lastFollowUpOn) : null,
    followUpCount: c.followUpCount,
    notes: c.notes,
  }))

  // Funnel counts: a candidate at "Offer" has also passed Contacted+Interview.
  const counts = RECRUITMENT_STAGES.map((stage, idx) => {
    const count = candidates.filter(
      (c) =>
        c.status !== "Rejected" &&
        c.status !== "Withdrawn" &&
        reachedStageIndex(c.stage, RECRUITMENT_STAGES) >= idx,
    ).length
    return { stage, count, idx }
  })
  // Include rejected/withdrawn in the contacted top-of-funnel total.
  const totalContacted = candidates.length
  const stages: FunnelStageStat[] = counts.map((c, i) => ({
    stage: c.stage,
    count: i === 0 ? totalContacted : c.count,
    convFromPrev:
      i === 0
        ? null
        : counts[i - 1].count > 0
          ? Math.round((c.count / (i === 1 ? totalContacted : counts[i - 1].count)) * 100)
          : 0,
  }))

  const hired = candidates.filter((c) => c.stage === "Hired").length
  const rejected = candidates.filter(
    (c) => c.status === "Rejected" || c.status === "Withdrawn",
  ).length
  const active = candidates.filter(
    (c) => c.stage !== "Hired" && c.status === "Active",
  ).length
  const totalFollowUps = candidates.reduce((a, c) => a + c.followUpCount, 0)
  const overallConversion =
    totalContacted > 0 ? Math.round((hired / totalContacted) * 100) : 0

  return {
    candidates,
    active,
    hired,
    rejected,
    totalFollowUps,
    stages,
    overallConversion,
  }
}

// ---------------------------------------------------------------------------
// Training funnel — Enquiry -> Enrolled -> Completed -> Placed.
// ---------------------------------------------------------------------------

export async function getTrainingFunnel(): Promise<TrainingFunnel> {
  const siteRows = (await db.select({ id: sites.id, name: sites.name }).from(sites)).map((s) => ({ id: s.id, name: normalizeSiteName(s.name) }))
  const userRows = await db
    .select({ id: userTable.id, name: userTable.name })
    .from(userTable)
  const rows = await db
    .select()
    .from(trainingLearners)
    .orderBy(desc(trainingLearners.enquiryOn))

  const learners: TrainingLearnerRow[] = rows.map((l) => ({
    id: l.id,
    name: l.name,
    program: l.program,
    siteName: l.siteId ? (normalizeSiteName(siteRows.find((s) => s.id === l.siteId)?.name) ?? null) : null,
    stage: l.stage,
    status: l.status,
    ownerName: l.ownerUserId
      ? (userRows.find((u) => u.id === l.ownerUserId)?.name ?? null)
      : null,
    enquiryOn: String(l.enquiryOn),
    enrolledOn: l.enrolledOn ? String(l.enrolledOn) : null,
    completedOn: l.completedOn ? String(l.completedOn) : null,
    placedOn: l.placedOn ? String(l.placedOn) : null,
    notes: l.notes,
  }))

  const counts = TRAINING_STAGES.map((stage, idx) => {
    const count = learners.filter(
      (l) =>
        l.status !== "Dropped" &&
        reachedStageIndex(l.stage, TRAINING_STAGES) >= idx,
    ).length
    return { stage, count, idx }
  })
  const totalEnquiries = learners.length
  const stages: FunnelStageStat[] = counts.map((c, i) => ({
    stage: c.stage,
    count: i === 0 ? totalEnquiries : c.count,
    convFromPrev:
      i === 0
        ? null
        : counts[i - 1].count > 0
          ? Math.round((c.count / (i === 1 ? totalEnquiries : counts[i - 1].count)) * 100)
          : 0,
  }))

  const placed = learners.filter((l) => l.stage === "Placed").length
  const dropped = learners.filter((l) => l.status === "Dropped").length
  const active = learners.filter(
    (l) => l.stage !== "Placed" && l.status === "Active",
  ).length
  const overallConversion =
    totalEnquiries > 0 ? Math.round((placed / totalEnquiries) * 100) : 0

  return { learners, active, placed, dropped, stages, overallConversion }
}

// ---------------------------------------------------------------------------
// Behaviour / activity tracking — leading indicators (effort).
// ---------------------------------------------------------------------------

export async function getActivitySummary(): Promise<ActivitySummary> {
  const siteRows = (await db.select({ id: sites.id, name: sites.name }).from(sites)).map((s) => ({ id: s.id, name: normalizeSiteName(s.name) }))
  const rows = await db
    .select()
    .from(activityLog)
    .orderBy(desc(activityLog.weekEnding), desc(activityLog.createdAt))

  const labelFor = (area: string, type: string) =>
    ACTIVITY_TYPES.find((a) => a.area === area && a.type === type)?.label ?? type

  const recent: ActivityRow[] = rows.slice(0, 50).map((r) => ({
    id: r.id,
    functionArea: r.functionArea,
    activityType: r.activityType,
    label: labelFor(r.functionArea, r.activityType),
    siteName: r.siteId ? (normalizeSiteName(siteRows.find((s) => s.id === r.siteId)?.name) ?? null) : null,
    weekEnding: String(r.weekEnding),
    count: r.count,
    notes: r.notes,
  }))

  // Totals for the most recent week present.
  const weekEnding = rows.length > 0 ? String(rows[0].weekEnding) : null
  const thisWeek = weekEnding
    ? rows.filter((r) => String(r.weekEnding) === weekEnding)
    : []
  const byType = ACTIVITY_TYPES.map((a) => ({
    ...a,
    count: thisWeek
      .filter((r) => r.functionArea === a.area && r.activityType === a.type)
      .reduce((sum, r) => sum + r.count, 0),
  }))

  return { weekEnding, byType, recent }
}
