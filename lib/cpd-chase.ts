import "server-only"
import { and, eq, gte, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers, emailLog, learningPlanItems, learningPlans, user } from "@/lib/db/schema"
import { sendEmail } from "@/lib/email"
import {
  CPD_KINDS,
  ALL_CPD_KINDS,
  detectCpdFindings,
  planCpdChase,
  routeCpdChase,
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

const subjectFor = (f: CpdFinding, stage: CpdStage) =>
  `${stage === "escalation" ? "Escalation: " : ""}Development plan — ${f.name} [${f.ref}]`

export interface CpdChasePlanRow { ref: string; type: string; name: string; stage: CpdStage; kind: string; recipients: string[]; detail: string }

/** Compute (and, only when enabled, send) the CPD chases due now. */
export async function runCpdChase(now = new Date()) {
  const findings = await loadCpdFindings(now)
  const since = new Date(now.getTime() - 120 * 86_400_000)
  const sent = await db
    .select({ subject: emailLog.subject, kind: emailLog.kind, createdAt: emailLog.createdAt })
    .from(emailLog)
    .where(and(inArray(emailLog.kind, ALL_CPD_KINDS), eq(emailLog.status, "sent"), gte(emailLog.createdAt, since)))

  const rows: CpdChasePlanRow[] = []
  for (const f of findings) {
    const mine = sent.filter((s) => s.subject.includes(`[${f.ref}]`))
    const actor = mine.filter((s) => s.kind === CPD_KINDS[f.type].actor).map((s) => s.createdAt).sort((a, b) => +a - +b)
    const esc = mine.filter((s) => s.kind === CPD_KINDS[f.type].escalation).map((s) => s.createdAt).sort((a, b) => +a - +b)
    const stages = planCpdChase({ firstActorChaseAt: actor[0] ?? null, lastActorChaseAt: actor.at(-1) ?? null, lastEscalationAt: esc.at(-1) ?? null }, now)
    for (const stage of stages) {
      const recipients = routeCpdChase(stage, f)
      if (recipients.length) rows.push({ ref: f.ref, type: f.type, name: f.name, stage, kind: CPD_KINDS[f.type][stage], recipients, detail: f.detail })
    }
  }

  const send = cpdChaseSendEnabled()
  let sentCount = 0
  if (send) {
    for (const r of rows) {
      const f = findings.find((x) => x.ref === r.ref)!
      for (const to of r.recipients) {
        const res = await sendEmail({
          to,
          subject: subjectFor(f, r.stage),
          kind: r.kind,
          html: `<p>${r.stage === "escalation" ? `Escalation for <strong>${f.name}</strong>` : `Hi ${f.name}`}: ${r.detail}.</p><p>Open the development plan in the app under Learning &rarr; Plans.</p>`,
        })
        if (res.ok) sentCount++
      }
    }
  }
  return { dryRun: !send, findings: findings.length, chases: rows.length, sent: sentCount, rows }
}
