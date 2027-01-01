"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { ensureBarberForUser } from "@/lib/team"
import { isSiteWeekConfirmed } from "@/lib/daily-takings"
import { fmtGBP, todayIso, weekEndingFor } from "@/lib/format"
import { takingsDateEditable } from "@/lib/takings-self-shared"
import { audit } from "@/lib/hr-audit"
import {
  CONFIRM_PREVIEW_LOCK,
  TAKINGS_WEEK_MIGRATION_PENDING,
  confirmationWriteBlock,
  takingsWeekSchemaReady,
} from "@/lib/confirmation-store"
import { buildAttestation } from "@/lib/confirmation-rules-shared"
import { recordAttestationAudited } from "@/lib/reattestation"
import { invalidateWeekAttestations, loadBarberWeek, writeWeeklyRent } from "@/lib/takings-week"
import { targetStatusesForWeek } from "@/lib/apprentice-target"
import { APPRENTICE_NO_TARGET_TEXT } from "@/lib/apprentice-target-shared"
import {
  auditLinesFor,
  barberAttestValues,
  barberTakingsKey,
  checkBarberAttest,
  checkWeeklyEdit,
  planRentSave,
} from "@/lib/takings-week-shared"
import {
  VARIANCE_REASON_LABEL,
  explainedPence,
  formatPence,
  parseVarianceLines,
  planVarianceSave,
  varianceCovered,
} from "@/lib/takings-variance-shared"
import { VARIANCE_MIGRATION_PENDING, varianceSchemaReady, writeVarianceLines } from "@/lib/takings-variance"

export type WeekActionState = { ok: boolean; error?: string; message?: string }

const money = (n: number) => fmtGBP(n, { decimals: true })

async function ownBarber() {
  const user = await requireUser()
  const barber = await ensureBarberForUser({ id: user.id, name: user.name, email: user.email })
  return { user, barber, actor: { id: user.id, name: user.name || user.email } }
}

async function weekEditable(siteId: number, weekEnding: string) {
  const today = todayIso()
  return takingsDateEditable({
    date: weekEnding < today ? weekEnding : today,
    today,
    currentWeekEnding: weekEndingFor(today),
    dateWeekEnding: weekEnding,
    dateWeekConfirmed: await isSiteWeekConfirmed(siteId, weekEnding),
  })
}

function readWeek(formData: FormData): string | null {
  const w = String(formData.get("weekEnding") ?? "")
  return /^\d{4}-\d{2}-\d{2}$/.test(w) && weekEndingFor(w) === w ? w : null
}

function revalidate(siteId: number) {
  revalidatePath("/my-takings")
  revalidatePath("/today")
  revalidatePath(`/my-site/${siteId}`)
}

/** The barber edits their own week's cash RTB and card RTB (the cash/card payment to the business). */
export async function saveWeeklyRent(_prev: WeekActionState, formData: FormData): Promise<WeekActionState> {
  const { barber, actor } = await ownBarber()
  const weekEnding = readWeek(formData)
  if (!weekEnding) return { ok: false, error: "Invalid week." }
  if (process.env.VERCEL_ENV === "preview") return { ok: false, error: CONFIRM_PREVIEW_LOCK }
  if (!(await takingsWeekSchemaReady())) return { ok: false, error: TAKINGS_WEEK_MIGRATION_PENDING }

  const week = await loadBarberWeek(barber.id, weekEnding)
  const allowed = checkWeeklyEdit({
    viewer: { ownBarberId: barber.id },
    targetBarberId: Number(formData.get("barberId")),
    editable: await weekEditable(barber.siteId, weekEnding),
    hasWeek: !!week?.weekly,
  })
  if (!allowed.ok) return allowed
  if (!week?.weekly) return { ok: false, error: "Enter your daily takings for this week first." }
  if ((await targetStatusesForWeek(weekEnding)).get(barber.id)?.kind === "apprentice") {
    return { ok: false, error: APPRENTICE_NO_TARGET_TEXT }
  }

  const plan = planRentSave({
    before: { cashRent: week.weekly.cashRent, cardRent: week.weekly.cardRent },
    rawCashRent: formData.get("cashRent"),
    rawCardRent: formData.get("cardRent"),
  })
  if (!plan.ok) return plan
  if (!plan.changes.length) return { ok: true, message: "No changes to save." }

  await writeWeeklyRent({ barberId: barber.id, weekEnding, ...plan.next, actor })
  for (const line of auditLinesFor({ scope: "weekly", barberId: barber.id, weekEnding, changes: plan.changes, by: actor.name })) {
    await audit({ barberId: barber.id, entity: "weekly-takings", entityId: `${barber.id}:${weekEnding}`, ...line, actor })
  }
  await invalidateWeekAttestations(barber.id, barber.siteId, weekEnding, actor)
  revalidate(barber.siteId)
  return { ok: true, message: "Saved." }
}

/**
 * The barber explains why their entered RTB differs from the RTB due (own week
 * only, editable weeks only). The submitted set replaces the live lines; old
 * lines are kept as removed history. Any change invalidates attestations.
 */
export async function saveVarianceLines(_prev: WeekActionState, formData: FormData): Promise<WeekActionState> {
  const { barber, actor } = await ownBarber()
  const weekEnding = readWeek(formData)
  if (!weekEnding) return { ok: false, error: "Invalid week." }
  if (process.env.VERCEL_ENV === "preview") return { ok: false, error: CONFIRM_PREVIEW_LOCK }
  if (!(await varianceSchemaReady())) return { ok: false, error: VARIANCE_MIGRATION_PENDING }

  const week = await loadBarberWeek(barber.id, weekEnding)
  const allowed = checkWeeklyEdit({
    viewer: { ownBarberId: barber.id },
    targetBarberId: Number(formData.get("barberId")),
    editable: await weekEditable(barber.siteId, weekEnding),
    hasWeek: !!week?.weekly,
  })
  if (!allowed.ok) return allowed
  if (!week?.weekly) return { ok: false, error: "Enter your daily takings for this week first." }

  const parsed = parseVarianceLines(formData.get("lines"))
  if (!parsed.ok) return parsed
  const plan = planVarianceSave(week.varianceLines, parsed.lines)
  if (!plan.changed) return { ok: true, message: "No changes to save." }

  await writeVarianceLines({ barberId: barber.id, weekEnding, keepIds: plan.keepIds, add: plan.add, actor })
  const describe = (l: { amountPence: number; reason: keyof typeof VARIANCE_REASON_LABEL; note: string | null }) =>
    `${formatPence(l.amountPence)} ${VARIANCE_REASON_LABEL[l.reason]}${l.note ? ` (${l.note})` : ""}`
  await audit({
    barberId: barber.id,
    entity: "takings-variance",
    entityId: `${barber.id}:${weekEnding}`,
    action: "variance-lines-saved",
    summary: `Weekly RTB W/E ${weekEnding}: explained variances by ${actor.name}. Removed: ${
      plan.remove.map(describe).join("; ") || "none"
    }. Added: ${plan.add.map(describe).join("; ") || "none"}. Explained total now ${formatPence(explainedPence(parsed.lines))}.`,
    detail: {
      weekEnding,
      removed: plan.remove.map((l) => ({ id: l.id, amountPence: l.amountPence, reason: l.reason, note: l.note })),
      added: plan.add.map((l) => ({ amountPence: l.amountPence, reason: l.reason, note: l.note })),
      explainedPence: explainedPence(parsed.lines),
    },
    actor,
  })
  await invalidateWeekAttestations(barber.id, barber.siteId, weekEnding, actor)
  revalidate(barber.siteId)
  revalidatePath(`/team/takings-confirm/${barber.id}`)
  return { ok: true, message: "Explanations saved." }
}

/** The barber's own "true and accurate" attestation — only when the week reconciles. */
export async function attestMyWeek(_prev: WeekActionState, formData: FormData): Promise<WeekActionState> {
  const { barber, actor } = await ownBarber()
  const weekEnding = readWeek(formData)
  if (!weekEnding) return { ok: false, error: "Invalid week." }
  const block = await confirmationWriteBlock()
  if (block) return { ok: false, error: block }
  if (!(await takingsWeekSchemaReady())) return { ok: false, error: TAKINGS_WEEK_MIGRATION_PENDING }

  const week = await loadBarberWeek(barber.id, weekEnding)
  if (!week) return { ok: false, error: "Barber record not found." }
  const check = checkBarberAttest({
    ticked: formData.get("attested"),
    version: formData.get("attestationVersion"),
    viewerBarberId: barber.id,
    targetBarberId: Number(formData.get("barberId")),
    anyEntered: week.days.some((d) => d.state === "entered"),
    locked: await isSiteWeekConfirmed(barber.siteId, weekEnding),
    reconciliation: week.reconciliation,
    fmt: money,
  })
  if (!check.ok) return check
  if (week.attestation.state === "valid") return { ok: true, message: "Already attested." }

  await recordAttestationAudited(
    buildAttestation({
      scope: "takings-barber",
      recordKey: barberTakingsKey(barber.id, weekEnding),
      period: weekEnding,
      attestedByUserId: actor.id,
      attestedByName: actor.name,
      attestedAt: new Date().toISOString(),
      values: barberAttestValues({
        barberId: barber.id,
        weekEnding,
        days: week.days,
        weekly: week.weekly,
        variances: varianceCovered(week.varianceLines),
      }),
    }),
    actor,
    barber.id,
  )
  revalidate(barber.siteId)
  return { ok: true, message: "Attested." }
}

