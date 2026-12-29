import "server-only"
import { and, eq, gte, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, emailLog, hrAuditLog, learningPlanItems, learningPlans, user } from "@/lib/db/schema"
import { sendEmail } from "@/lib/email"
import { appUrl } from "@/lib/hr-notify"
import {
  CPD_SUMMARY_AUDIT_ENTITY,
  CPD_SUMMARY_KIND,
  buildCpdConfirmActions,
  buildCpdSummaryEmails,
  cpdRunDate,
  groupChaseRuns,
  summaryStage,
  type CpdConfirmAction,
  type CpdRun,
  type CpdSummaryConfirmation,
  type CpdSummaryRow,
  type CpdSummaryStage,
} from "@/lib/cpd-chase-summary-shared"
import {
  buildCpdPreview,
  buildCpdRunLog,
  nextCpdRunAt,
  type CpdPreviewPerson,
  type CpdRunLog,
} from "@/lib/cpd-chase-preview-shared"
import {
  CPD_KINDS,
  CPD_WHAT_NEEDED,
  ALL_CPD_KINDS,
  allCpdRecipients,
  buildCpdDeliveryActions,
  detectCpdFindings,
  planCpdChase,
  routeCpdChase,
  type CpdDeliveryAction,
  type CpdDeliveryOwner,
  type CpdFinding,
  type CpdStage,
} from "@/lib/cpd-chase-shared"

/** Sending is OFF unless explicitly enabled on production. */
export function cpdChaseSendEnabled(): boolean {
  return process.env.VERCEL_ENV === "production" && process.env.CPD_CHASE_SEND_ENABLED === "1"
}

export async function loadCpdFindings(now = new Date()): Promise<CpdFinding[]> {
  const users = await db.select({ id: user.id, email: user.email }).from(user)
  const emailById = new Map(users.map((u) => [u.id, u.email]))
  const people = (
    await db
      .select({ id: barbers.id, name: barbers.name, active: barbers.active, userId: barbers.userId, managerUserId: barbers.managerUserId, leavingDate: barbers.leavingDate })
      .from(barbers)
  ).map((b) => ({
    barberId: b.id,
    name: b.name,
    active: b.active,
    leavingDate: b.leavingDate,
    email: b.userId ? emailById.get(b.userId) ?? null : null,
    managerEmail: b.managerUserId ? emailById.get(b.managerUserId) ?? null : null,
  }))
  const plans = (await db.select().from(learningPlans)).map((p) => ({ barberId: p.barberId, planId: p.id, targetRole: p.targetRole, lastReviewedAt: p.lastReviewedAt }))
  const items = (await db.select().from(learningPlanItems)).map((i) => ({ planId: i.planId, itemId: i.id, title: i.title, status: i.status, targetDate: i.targetDate, notes: i.notes }))
  return detectCpdFindings({ people, plans, items, now })
}

export interface CpdFindingHistory {
  finding: CpdFinding
  firstActorChaseAt: Date | null
  lastActorChaseAt: Date | null
  lastEscalationAt: Date | null
  /** Any stage, for delivery actions. */
  firstChaseAt: Date | null
  lastChaseAt: Date | null
}

/** Live findings with their chase history from email_log (subject carries [ref]). */
export async function loadCpdChaseHistory(now = new Date()): Promise<CpdFindingHistory[]> {
  const findings = await loadCpdFindings(now)
  const since = new Date(now.getTime() - 120 * 86_400_000)
  const sent = await db
    .select({ subject: emailLog.subject, kind: emailLog.kind, createdAt: emailLog.createdAt })
    .from(emailLog)
    .where(and(inArray(emailLog.kind, ALL_CPD_KINDS), eq(emailLog.status, "sent"), gte(emailLog.createdAt, since)))
  return findings.map((f) => {
    const mine = sent.filter((s) => s.subject.includes(`[${f.ref}]`))
    const at = (kind?: string) =>
      mine.filter((s) => !kind || s.kind === kind).map((s) => s.createdAt).sort((a, b) => +a - +b)
    const actor = at(CPD_KINDS[f.type].actor)
    const esc = at(CPD_KINDS[f.type].escalation)
    const any = at()
    return {
      finding: f,
      firstActorChaseAt: actor[0] ?? null,
      lastActorChaseAt: actor.at(-1) ?? null,
      lastEscalationAt: esc.at(-1) ?? null,
      firstChaseAt: any[0] ?? null,
      lastChaseAt: any.at(-1) ?? null,
    }
  })
}

/** Ravi + Luke delivery actions for every chased finding (read-only, derived). */
export async function loadCpdDeliveryActions(
  owners: { training: CpdDeliveryOwner | null; hr: CpdDeliveryOwner | null },
  now = new Date(),
): Promise<CpdDeliveryAction[]> {
  const history = await loadCpdChaseHistory(now)
  return buildCpdDeliveryActions(history, owners)
}

const subjectFor = (f: CpdFinding, stage: CpdStage) =>
  `${stage === "escalation" ? "Escalation: " : ""}Development plan — ${f.name} [${f.ref}]`

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)

function bodyFor(f: CpdFinding, stage: CpdStage, sinceText: string, _now: Date) {
  return [
    `<p>${stage === "escalation" ? "Escalation — " : ""}<strong>${esc(f.name)}</strong>: ${esc(CPD_WHAT_NEEDED[f.type])}.</p>`,
    `<p>${esc(f.detail)}. Outstanding since ${sinceText}.</p>`,
    `<p>${esc(f.name)}: open your development plan in the app under Learning &rarr; Plans. Luke (HR) and Ravi (Training) own delivery of this requirement.</p>`,
  ].join("")
}

export interface CpdChasePlanRow { ref: string; type: string; name: string; stage: CpdStage; summaryStage: CpdSummaryStage; kind: string; to: string; cc: string[]; bcc: string[]; recipients: string[]; detail: string }

/**
 * Compute (and, only when enabled, send) the CPD chases due now. One email per
 * chase, To the person only. Then, if anything was chased, ONE summary to each
 * of Ravi, Luke and Cosmin (To that leader only), at most once per run date.
 */
export async function runCpdChase(now = new Date()) {
  const history = await loadCpdChaseHistory(now)
  const runDate = cpdRunDate(now)
  const rows: (CpdChasePlanRow & { finding: CpdFinding; summary: CpdSummaryRow })[] = []
  for (const h of history) {
    const f = h.finding
    const stages = planCpdChase(h, now)
    for (const stage of stages) {
      const r = routeCpdChase(stage, f)
      if (!r) continue
      const sStage = summaryStage(stage, h.firstChaseAt != null)
      const since = cpdRunDate(h.firstChaseAt ?? now)
      rows.push({
        ref: f.ref, type: f.type, name: f.name, stage, summaryStage: sStage, kind: CPD_KINDS[f.type][stage],
        to: r.to, cc: r.cc, bcc: r.bcc, recipients: allCpdRecipients(r), detail: f.detail, finding: f,
        summary: { ref: f.ref, name: f.name, type: f.type, stage: sStage, whatNeeded: CPD_WHAT_NEEDED[f.type], since },
      })
    }
  }

  const send = cpdChaseSendEnabled()
  let sentCount = 0
  const chased: CpdSummaryRow[] = []
  if (send) {
    for (const r of rows) {
      const res = await sendEmail({ to: r.to, subject: subjectFor(r.finding, r.stage), kind: r.kind, html: bodyFor(r.finding, r.stage, r.summary.since, now) })
      if (res.ok) {
        sentCount++
        chased.push(r.summary)
      }
    }
  }

  // Dry run projects the summaries from what would be chased.
  const summaries = buildCpdSummaryEmails(runDate, send ? chased : rows.map((r) => r.summary), appUrl())
  let summariesSent = 0
  if (send && summaries.length) {
    const already = await summariesAlreadySent(runDate)
    for (const s of summaries) {
      if (already.has(s.to.toLowerCase())) continue
      const res = await sendEmail({ to: s.to, subject: s.subject, kind: s.kind, html: s.html })
      if (res.ok) summariesSent++
    }
  }
  return {
    dryRun: !send,
    runDate,
    findings: history.length,
    chases: rows.length,
    rechases: rows.filter((r) => r.summaryStage === "re-chase").length,
    firstChases: rows.filter((r) => r.summaryStage === "first").length,
    escalations: rows.filter((r) => r.summaryStage === "escalation").length,
    sent: sentCount,
    summaries: summaries.map((s) => ({ to: s.to, cc: s.cc, bcc: s.bcc, subject: s.subject })),
    summariesSent,
    rows: rows.map(({ finding: _f, summary: _s, ...r }) => r),
  }
}

/** Leaders who already got a summary for this run date (idempotent re-runs). */
async function summariesAlreadySent(runDate: string): Promise<Set<string>> {
  const rows = await db
    .select({ to: emailLog.recipient, subject: emailLog.subject })
    .from(emailLog)
    .where(and(eq(emailLog.kind, CPD_SUMMARY_KIND), eq(emailLog.status, "sent")))
  return new Set(rows.filter((r) => r.subject.includes(`[cpd-summary:${runDate}]`)).map((r) => String(r.to).toLowerCase()))
}

/** Every sent chase run from CPD_SUMMARY_FROM on, grouped by London run date. */
export async function loadCpdChaseRuns(): Promise<CpdRun[]> {
  const log = await db
    .select({ subject: emailLog.subject, kind: emailLog.kind, createdAt: emailLog.createdAt })
    .from(emailLog)
    .where(and(inArray(emailLog.kind, ALL_CPD_KINDS), eq(emailLog.status, "sent")))
  return groupChaseRuns(log)
}

export async function loadCpdSummaryConfirmations(): Promise<CpdSummaryConfirmation[]> {
  const rows = await db
    .select({ entityId: hrAuditLog.entityId, actorUserId: hrAuditLog.actorUserId, actorName: hrAuditLog.actorName, createdAt: hrAuditLog.createdAt })
    .from(hrAuditLog)
    .where(and(eq(hrAuditLog.entity, CPD_SUMMARY_AUDIT_ENTITY), eq(hrAuditLog.action, "confirmed")))
  return rows
    .map((r) => {
      const [runDate, leaderEmail] = String(r.entityId ?? "").split("|")
      return runDate && leaderEmail ? { runDate, leaderEmail, confirmedAt: r.createdAt, confirmedByUserId: r.actorUserId, confirmedByName: r.actorName } : null
    })
    .filter((x): x is CpdSummaryConfirmation => !!x)
}

/**
 * Read-only preview of the next scheduled run (08:00 UK) plus the log of what
 * past runs actually sent. Uses the live detection/cadence/routing; sends nothing.
 */
export async function loadCpdChasePreview(now = new Date()): Promise<{ runAt: Date; sendEnabled: boolean; people: CpdPreviewPerson[]; runs: CpdRunLog[] }> {
  const runAt = nextCpdRunAt(now)
  const [history, flags, log] = await Promise.all([
    loadCpdChaseHistory(runAt),
    db.select({ id: barbers.id, isApprentice: barbers.isApprentice }).from(barbers),
    db
      .select({ kind: emailLog.kind, recipient: emailLog.recipient, subject: emailLog.subject, status: emailLog.status, createdAt: emailLog.createdAt })
      .from(emailLog)
      .where(inArray(emailLog.kind, [...ALL_CPD_KINDS, CPD_SUMMARY_KIND])),
  ])
  const apprentice = new Map(flags.map((f) => [f.id, f.isApprentice]))
  const people = buildCpdPreview(history.map((h) => ({ ...h, isApprentice: apprentice.get(h.finding.barberId) ?? false })), runAt)
  return { runAt, sendEnabled: cpdChaseSendEnabled(), people, runs: buildCpdRunLog(log) }
}

/** All CPD summary confirm actions (confirmed and not), with the runs behind them. */
export async function loadCpdConfirmActions(): Promise<{ runs: CpdRun[]; actions: CpdConfirmAction[] }> {
  const [runs, confirmations, users] = await Promise.all([
    loadCpdChaseRuns(),
    loadCpdSummaryConfirmations(),
    db.select({ id: user.id, email: user.email }).from(user),
  ])
  const userIdByEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.id]))
  const actions = buildCpdConfirmActions(runs.map((r) => ({ runDate: r.runDate, chased: r.rows.length })), userIdByEmail, confirmations)
  return { runs, actions }
}
