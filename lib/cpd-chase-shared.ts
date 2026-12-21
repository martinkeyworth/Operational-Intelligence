// CPD / training action-plan chase — pure detection, cadence and routing.
//
// Cadence approved by Martin 21 Dec 2026. Sending is OFF (dry run) unless
// CPD_CHASE_SEND_ENABLED=1 on production; enabling sends needs separate approval.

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
 * never reviewed, or last review in an earlier calendar month). The rest were
 * approved by Martin on 21 Dec 2026 (7-day grace, then weekly).
 */
export const CPD_CADENCE = {
  reviewPeriod: "calendar-month" as const, // existing app rule
  reviewGraceDays: 7, // APPROVED: chase from the 8th of the month
  actorRechaseDays: 7, // APPROVED: re-chase the actor weekly
  escalateAfterDays: 7, // APPROVED: escalate 7 days after the first actor chase
  escalationRechaseDays: 7, // APPROVED: re-escalate weekly while unresolved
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

/** Cc on every CPD chase email, at every stage (Martin's rule, 21 Dec 2026). */
export const CPD_CHASE_CC: readonly string[] = [PEOPLE_LEAD_EMAIL, TRAINING_LEAD_EMAIL, CPD_COSMIN_EMAIL]

export interface CpdChaseRecipients { to: string; cc: string[] }

/**
 * One rule for first chase, weekly re-chase and escalation alike:
 * To = the person whose plan is missing/stale; Cc = Luke + Ravi + Cosmin.
 * Martin is never To or Cc. A Cc lead who is the person themselves is not
 * copied twice. A person with no login email can't be To, so Luke (HR) takes
 * To and Ravi + Cosmin stay on Cc; the email names the person either way.
 */
export function routeCpdChase(_stage: CpdStage, f: Pick<CpdFinding, "actorEmail">): CpdChaseRecipients | null {
  const actor = lower(f.actorEmail)
  const cc = CPD_CHASE_CC.filter((e) => e !== actor && e !== CPD_CEO_EMAIL)
  if (actor && actor !== CPD_CEO_EMAIL) return { to: actor, cc }
  const [to, ...rest] = cc
  return to ? { to, cc: rest } : null
}

/** Every address on a chase email, for audit/assertions. */
export const allCpdRecipients = (r: CpdChaseRecipients | null) => (r ? [r.to, ...r.cc] : [])

/** Delivery actions only from chases sent from the 22 Dec 2026 08:00 UK run on (today's 11 first chases excluded). */
export const CPD_DELIVERY_ACTIONS_FROM = "2026-12-22T00:00:00Z"

export const CPD_WHAT_NEEDED: Record<CpdFindingType, string> = {
  "plan-missing": "Set up a development plan (target role and actions)",
  "plan-review-overdue": "Complete this month's development plan review",
  "action-overdue": "Deliver the overdue plan action",
  "evidence-missing": "Record evidence for the completed plan action",
}

export interface CpdDeliveryOwner { userId: string; email: string; name: string }
export interface CpdDeliveryAction {
  key: string
  ref: string
  barberId: number
  personName: string
  title: string
  detail: string
  ownerUserIds: string[]
  ownerLabel: string
  /** Next chase date: last chase + the weekly cadence. */
  dueDate: string
  createdAt: string
}

/**
 * Whenever a CPD chase has fired for a finding (on/after CPD_DELIVERY_ACTIONS_FROM),
 * Ravi (training) and Luke (HR) both own an action to deliver that person's CPD
 * requirement. Derived from the live finding + chase history, so it refreshes on
 * every load and disappears once the finding is resolved. Never owned by Martin.
 */
export function buildCpdDeliveryActions(
  rows: { finding: CpdFinding; firstChaseAt: Date | null; lastChaseAt: Date | null }[],
  owners: { training: CpdDeliveryOwner | null; hr: CpdDeliveryOwner | null },
): CpdDeliveryAction[] {
  const from = new Date(CPD_DELIVERY_ACTIONS_FROM).getTime()
  const people = [owners.training, owners.hr].filter(
    (p): p is CpdDeliveryOwner => !!p && lower(p.email) !== CPD_CEO_EMAIL,
  )
  if (!people.length) return []
  const out: CpdDeliveryAction[] = []
  for (const { finding: f, firstChaseAt, lastChaseAt } of rows) {
    if (!lastChaseAt || lastChaseAt.getTime() < from) continue
    const since = ymd(firstChaseAt ?? lastChaseAt)
    const due = ymd(new Date(lastChaseAt.getTime() + CPD_CADENCE.actorRechaseDays * 86_400_000))
    out.push({
      key: `cpd-delivery:${f.ref}`,
      ref: f.ref,
      barberId: f.barberId,
      personName: f.name,
      title: `Deliver CPD for ${f.name}: ${CPD_WHAT_NEEDED[f.type]}`,
      detail: `${f.detail}. Chased since ${since}; next chase ${due}.`,
      ownerUserIds: people.map((p) => p.userId),
      ownerLabel: people.map((p) => p.name).join(" / "),
      dueDate: due,
      createdAt: ymd(lastChaseAt),
    })
  }
  return out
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
