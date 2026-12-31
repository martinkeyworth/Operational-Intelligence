import "server-only"
import { and, eq, isNull, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { payslipConfirmations, siteConfirmations, sublettingTakings, weeklyTakings } from "@/lib/db/schema"
import { audit } from "@/lib/hr-audit"
import type { Attestation } from "@/lib/confirmation-rules-shared"
import {
  confirmationSchemaReady,
  confirmationWriteBlock,
  invalidateAttestation,
  latestAttestation,
  recordAttestation,
} from "@/lib/confirmation-store"
import {
  planReattestation,
  reattestedAudit,
  siteWeekKey,
  siteWeekValues,
  takingsKey,
  takingsValues,
  type ReattestPlan,
} from "@/lib/reattestation-shared"

import { varianceCovered } from "@/lib/takings-variance-shared"
import { loadVarianceLines } from "@/lib/takings-variance"

type Actor = { id: string | null; name: string }
type Covered = Record<string, string | number | boolean | null>

/** Record an attestation; if it replaces one invalidated by a change, audit the re-attestation. */
export async function recordAttestationAudited(a: Attestation, actor: Actor, barberId: number | null): Promise<void> {
  const prior = await latestAttestation(a.recordKey)
  await recordAttestation(a)
  const line = reattestedAudit(prior, a)
  if (line) await audit({ barberId, entity: "attestation", entityId: a.recordKey, ...line, actor })
}

/**
 * Call after any write to values a manager may have attested. If a live
 * attestation covered them and they changed: invalidate it, reopen the
 * underlying confirmation, and audit the change + invalidation. No-op when
 * nothing changed, nothing was attested, or writes are blocked (preview).
 */
export async function reattestIfChanged(i: {
  recordKey: string
  next: Covered
  actor: Actor
  barberId: number | null
  reopen?: () => Promise<void>
}): Promise<ReattestPlan | null> {
  if (!(await confirmationSchemaReady())) return null
  const plan = planReattestation(await latestAttestation(i.recordKey), i.next, new Date().toISOString(), i.actor.name)
  if (!plan) return null
  if (await confirmationWriteBlock()) return null
  await invalidateAttestation(i.recordKey, plan.changed)
  if (i.reopen) await i.reopen()
  for (const a of plan.audits) await audit({ barberId: i.barberId, entity: "attestation", entityId: i.recordKey, ...a, actor: i.actor })
  return plan
}

// --- Site week ----------------------------------------------------------------

export async function currentSiteWeekValues(siteId: number, weekEnding: string): Promise<Covered> {
  const [[conf], [sub], [tot]] = await Promise.all([
    db
      .select({ headcount: siteConfirmations.headcountConfirmed })
      .from(siteConfirmations)
      .where(and(eq(siteConfirmations.siteId, siteId), eq(siteConfirmations.weekEnding, weekEnding))),
    db
      .select({ amount: sublettingTakings.amount })
      .from(sublettingTakings)
      .where(and(eq(sublettingTakings.siteId, siteId), eq(sublettingTakings.weekEnding, weekEnding))),
    db
      .select({ total: sql<string>`coalesce(sum(${weeklyTakings.cash} + ${weeklyTakings.card}), 0)` })
      .from(weeklyTakings)
      .where(and(eq(weeklyTakings.siteId, siteId), eq(weeklyTakings.weekEnding, weekEnding))),
  ])
  return siteWeekValues({
    siteId,
    weekEnding,
    headcountConfirmed: conf?.headcount ?? null,
    subletting: sub?.amount ?? null,
    takingsTotal: tot?.total ?? 0,
  })
}

/** Site-week figures (subletting, takings total) changed: reopen the site confirmation + manager-capacity role confirmation. */
export async function reattestSiteWeek(siteId: number, weekEnding: string, actor: Actor) {
  return reattestIfChanged({
    recordKey: siteWeekKey(siteId, weekEnding),
    next: await currentSiteWeekValues(siteId, weekEnding),
    actor,
    barberId: null,
    reopen: async () => {
      await db
        .update(siteConfirmations)
        .set({ confirmed: false })
        .where(and(eq(siteConfirmations.siteId, siteId), eq(siteConfirmations.weekEnding, weekEnding)))
      await db.execute(sql`update role_confirmations set attested = false
        where site_id = ${siteId} and week_ending = ${weekEnding} and role = 'site-manager' and withdrawn_at is null`)
    },
  })
}

// --- Takings --------------------------------------------------------------------

export async function currentTakingsValues(barberId: number, weekEnding: string): Promise<Covered | null> {
  const [row] = await db
    .select({ cash: weeklyTakings.cash, card: weeklyTakings.card, cashRent: weeklyTakings.cashRent, cardRent: weeklyTakings.cardRent, tips: weeklyTakings.tips })
    .from(weeklyTakings)
    .where(and(eq(weeklyTakings.barberId, barberId), eq(weeklyTakings.weekEnding, weekEnding)))
  if (!row) return null
  // The confirming manager attests the explanations as well as the figures.
  const variances = varianceCovered(await loadVarianceLines(barberId, weekEnding))
  return { ...takingsValues({ barberId, weekEnding, ...row }), ...variances }
}

/** Takings changed: the manager's takings attestation goes stale (the routed item reappears as "Re-confirm"). */
export async function reattestTakings(barberId: number, siteId: number, weekEnding: string, actor: Actor) {
  const next = await currentTakingsValues(barberId, weekEnding)
  const takings = next ? await reattestIfChanged({ recordKey: takingsKey(barberId, weekEnding), next, actor, barberId }) : null
  const site = await reattestSiteWeek(siteId, weekEnding, actor)
  return { takings, site }
}

// --- Payslip --------------------------------------------------------------------

/** Withdraw the live manager-side confirmation so the payslip task reopens for the manager in force. */
export function reopenPayslipManager(payslipId: number, actor: Actor) {
  return async () => {
    await db
      .update(payslipConfirmations)
      .set({ withdrawnAt: new Date(), withdrawnByUserId: actor.id, withdrawnByName: actor.name, withdrawReason: "Payslip figures changed after manager attestation" })
      .where(and(eq(payslipConfirmations.payslipId, payslipId), eq(payslipConfirmations.side, "manager"), isNull(payslipConfirmations.withdrawnAt)))
  }
}
