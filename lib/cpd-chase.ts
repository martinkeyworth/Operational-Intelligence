import "server-only"
import { and, eq, gte, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, emailLog, learningPlanItems, learningPlans, user } from "@/lib/db/schema"
import { sendEmail } from "@/lib/email"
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

function bodyFor(f: CpdFinding, stage: CpdStage, since: Date | null, now: Date) {
  const sinceText = (since ?? now).toISOString().slice(0, 10)
  return [
    `<p>${stage === "escalation" ? "Escalation — " : ""}<strong>${esc(f.name)}</strong>: ${esc(CPD_WHAT_NEEDED[f.type])}.</p>`,
    `<p>${esc(f.detail)}. Outstanding since ${sinceText}.</p>`,
    `<p>${esc(f.name)}: open your development plan in the app under Learning &rarr; Plans. Luke (HR) and Ravi (Training) own delivery of this requirement.</p>`,
  ].join("")
}

export interface CpdChasePlanRow { ref: string; type: string; name: string; stage: CpdStage; kind: string; to: string; cc: string[]; recipients: string[]; detail: string }

/** Compute (and, only when enabled, send) the CPD chases due now. One email per chase: To person, Cc Luke + Ravi + Cosmin. */
export async function runCpdChase(now = new Date()) {
  const history = await loadCpdChaseHistory(now)
  const rows: (CpdChasePlanRow & { since: Date | null; finding: CpdFinding })[] = []
  for (const h of history) {
    const f = h.finding
    const stages = planCpdChase(h, now)
    for (const stage of stages) {
      const r = routeCpdChase(stage, f)
      if (!r) continue
      rows.push({ ref: f.ref, type: f.type, name: f.name, stage, kind: CPD_KINDS[f.type][stage], to: r.to, cc: r.cc, recipients: allCpdRecipients(r), detail: f.detail, since: h.firstChaseAt, finding: f })
    }
  }

  const send = cpdChaseSendEnabled()
  let sentCount = 0
  if (send) {
    for (const r of rows) {
      const res = await sendEmail({ to: r.to, cc: r.cc, subject: subjectFor(r.finding, r.stage), kind: r.kind, html: bodyFor(r.finding, r.stage, r.since, now) })
      if (res.ok) sentCount++
    }
  }
  return {
    dryRun: !send,
    findings: history.length,
    chases: rows.length,
    sent: sentCount,
    rows: rows.map(({ since: _s, finding: _f, ...r }) => r),
  }
}
