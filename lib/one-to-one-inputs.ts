import "server-only"
import { eq, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { learningPlanItems, learningPlans } from "@/lib/db/schema"
import { loadCpdChaseHistory } from "@/lib/cpd-chase"
import { loadOneToOneMeasures, type OneToOneMeasures } from "@/lib/one-to-one-measures"
import {
  cpdProgressInput,
  reviewInputFor,
  utilisationInputFor,
  type CpdProgressInput,
  type ReviewInput,
  type UtilisationInput,
} from "@/lib/one-to-one-inputs-shared"

export type OneToOneInputs = { cpd: CpdProgressInput; utilisation: UtilisationInput; reviews: ReviewInput; measures: OneToOneMeasures }

/** Read-only: existing learning plan + CPD chase history, the Booksy snapshots and the weekly measures. */
export async function loadOneToOneInputs(barberId: number, now = new Date()): Promise<OneToOneInputs> {
  const [plans, history, measures] = await Promise.all([
    db.select().from(learningPlans).where(eq(learningPlans.barberId, barberId)),
    loadCpdChaseHistory(now).catch(() => []),
    loadOneToOneMeasures(barberId, now),
  ])
  const plan = plans[0] ?? null
  const items = plan
    ? await db
        .select({ status: learningPlanItems.status, targetDate: learningPlanItems.targetDate, title: learningPlanItems.title })
        .from(learningPlanItems)
        .where(inArray(learningPlanItems.planId, [plan.id]))
    : []
  const chases = history
    .filter((h) => h.finding.barberId === barberId)
    .map((h) => ({
      ref: h.finding.ref,
      type: h.finding.type,
      detail: h.finding.detail,
      firstChaseAt: h.firstChaseAt,
      lastChaseAt: h.lastChaseAt,
      lastEscalationAt: h.lastEscalationAt,
    }))
  return {
    cpd: cpdProgressInput({
      plan: plan ? { planId: plan.id, targetRole: plan.targetRole, lastReviewedAt: plan.lastReviewedAt } : null,
      items,
      chases,
      today: now.toISOString().slice(0, 10),
    }),
    utilisation: utilisationInputFor(barberId),
    reviews: reviewInputFor(barberId),
    measures,
  }
}
