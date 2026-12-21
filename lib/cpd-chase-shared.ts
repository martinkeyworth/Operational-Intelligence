// CPD / training action-plan chase — pure detection, cadence and routing.
//
// PREVIEW (21 Dec 2026). Sending is OFF unless CPD_CHASE_SEND_ENABLED=1 on
// production. Cadence values marked PROPOSED are not set anywhere in the app
// today and need Martin's approval.

import { PEOPLE_LEAD_EMAIL, TRAINING_LEAD_EMAIL } from "@/lib/ceo-chase-policy-shared"

export const CPD_CEO_EMAIL = "martin@lessthanzerobarbers.com"
export const CPD_MARIO_EMAIL = "mario@lessthanzerobarbers.com"
export const CPD_COSMIN_EMAIL = "cosmin@lessthanzerobarbers.com"

export type CpdFindingType = "plan-missing" | "plan-review-overdue" | "action-overdue" | "evidence-missing"
export type CpdStage = "actor" | "escalation"

export const CPD_KINDS = {
  "plan-missing": { actor: "cpd-plan-missing", escalation: "cpd-plan-missing-escalation" },
  "plan-review-overdue": { actor: "cpd-plan-review-overdue", escalation: "cpd-plan-review-overdue-escalation" },
  "action-overdue": { actor: "cpd-action-overdue", escalation: "cpd-action-overdue-escalation" },
  "evidence-missing": { actor: "cpd-evidence-missing", escalation: "cpd-evidence-missing-escalation" },
} as const satisfies Record<CpdFindingType, Record<CpdStage, string>>

export const ALL_CPD_KINDS: string[] = Object.values(CPD_KINDS).flatMap((k) => [k.actor, k.escalation])

/**
 * Cadence. REVIEW_PERIOD is the app's existing rule (lib/learning.ts reviewDue:
 * never reviewed, or last review in an earlier calendar month). The rest are
 * PROPOSED and flagged for Martin's approval.
 */
export const CPD_CADENCE = {
  reviewPeriod: "calendar-month" as const, // existing app rule
  reviewGraceDays: 7, // PROPOSED: chase from the 8th of the month
  actorRechaseDays: 7, // PROPOSED: re-chase the actor weekly
  escalateAfterDays: 7, // PROPOSED: escalate 7 days after the first actor chase
  escalationRechaseDays: 7, // PROPOSED: re-escalate weekly while unresolved
}

export interface CpdPerson {
  barberId: number
  name: string
  email: string | null
  managerEmail: string | null
  active: boolean
  leavingDate?: string | null
}
export interface CpdPlan { barberId: number; planId: number; targetRole: string | null; lastReviewedAt: Date | null }
export interface CpdItem { planId: number; itemId: number; title: string | null; status: string; targetDate: string | null; notes: string | null }

export interface CpdFinding {
  type: CpdFindingType
  barberId: number
  name: string
  ref: string
  detail: string
  actorEmail: string | null
  managerEmail: string | null
}

const lower = (e: string | null | undefined) => (e ?? "").trim().toLowerCase()
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const period = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`

/** Detect outstanding CPD / training-plan findings from live rows. */
export function detectCpdFindings(input: { people: CpdPerson[]; plans: CpdPlan[]; items: CpdItem[]; now: Date }): CpdFinding[] {
  const { now } = input
  const today = ymd(now)
  const planByBarber = new Map(input.plans.map((p) => [p.barberId, p]))
  const itemsByPlan = new Map<number, CpdItem[]>()
  for (const i of input.items) itemsByPlan.set(i.planId, [...(itemsByPlan.get(i.planId) ?? []), i])
  const inGrace = now.getUTCDate() <= CPD_CADENCE.reviewGraceDays
  const out: CpdFinding[] = []

  for (const p of input.people) {
    if (!p.active || (p.leavingDate && p.leavingDate <= today)) continue
    // The CEO's own plan is never chased, to him or about him.
    if ((p.email ?? "").toLowerCase() === CPD_CEO_EMAIL) continue
    const base = { barberId: p.barberId, name: p.name, actorEmail: p.email, managerEmail: p.managerEmail }
    const plan = planByBarber.get(p.barberId)
    const items = plan ? itemsByPlan.get(plan.planId) ?? [] : []

    if (!plan || (!plan.targetRole && items.length === 0)) {
      out.push({ ...base, type: "plan-missing", ref: `cpd:plan-missing:${p.barberId}`, detail: !plan ? "No development plan" : "Plan has no target role and no actions" })
      continue
    }
    const reviewDue = !plan.lastReviewedAt || period(plan.lastReviewedAt) < period(now)
    if (reviewDue && !inGrace) {
      out.push({ ...base, type: "plan-review-overdue", ref: `cpd:review:${p.barberId}:${period(now)}`, detail: plan.lastReviewedAt ? `Last reviewed ${ymd(plan.lastReviewedAt)}` : "Never reviewed" })
    }
    for (const i of items) {
      if (i.status !== "complete" && i.targetDate && i.targetDate < today) {
        out.push({ ...base, type: "action-overdue", ref: `cpd:action:${i.itemId}`, detail: `${i.title ?? "Action"} — target ${i.targetDate}` })
      }
      // PROPOSED proxy: plan items have no evidence field, so a completed item
      // with empty notes is treated as "evidence missing".
      if (i.status === "complete" && !(i.notes ?? "").trim()) {
        out.push({ ...base, type: "evidence-missing", ref: `cpd:evidence:${i.itemId}`, detail: `${i.title ?? "Action"} marked complete with no evidence notes` })
      }
    }
  }
  return out
}

/**
 * Recipients for one chase stage. Actor first (the barber/apprentice). The
 * escalation goes to Ravi (training) + Luke (people/HR) + the person's manager
 * (so Mario or Cosmin only when they manage that person). Never Martin; the
 * actor is never their own escalation recipient.
 */
export function routeCpdChase(stage: CpdStage, f: Pick<CpdFinding, "actorEmail" | "managerEmail">): string[] {
  const actor = lower(f.actorEmail)
  const set = new Set<string>()
  if (stage === "actor") {
    if (actor) set.add(actor)
  } else {
    set.add(TRAINING_LEAD_EMAIL)
    set.add(PEOPLE_LEAD_EMAIL)
    const mgr = lower(f.managerEmail)
    if (mgr) set.add(mgr)
    set.delete(actor)
  }
  set.delete(CPD_CEO_EMAIL)
  return [...set]
}

export interface CpdChaseHistory { firstActorChaseAt: Date | null; lastActorChaseAt: Date | null; lastEscalationAt: Date | null }

const days = (ms: number) => ms / 86_400_000

/** Which stages are due now for a finding, given its chase history. */
export function planCpdChase(h: CpdChaseHistory, now: Date): CpdStage[] {
  const stages: CpdStage[] = []
  if (!h.lastActorChaseAt || days(now.getTime() - h.lastActorChaseAt.getTime()) >= CPD_CADENCE.actorRechaseDays) stages.push("actor")
  const first = h.firstActorChaseAt
  if (first && days(now.getTime() - first.getTime()) >= CPD_CADENCE.escalateAfterDays) {
    if (!h.lastEscalationAt || days(now.getTime() - h.lastEscalationAt.getTime()) >= CPD_CADENCE.escalationRechaseDays) stages.push("escalation")
  }
  return stages
}
