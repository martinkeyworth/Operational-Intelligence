"use server"

import { revalidatePath } from "next/cache"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { barbers } from "@/lib/db/schema"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { buildAttestation } from "@/lib/confirmation-rules-shared"
import { confirmationWriteBlock } from "@/lib/confirmation-store"
import { currentTakingsValues, recordAttestationAudited } from "@/lib/reattestation"
import { checkTakingsManagerConfirm, takingsKey } from "@/lib/reattestation-shared"
import { loadDirectory } from "@/lib/routing/server"

export type TakingsConfirmState = { ok: boolean; error?: string; message?: string }

/**
 * Manager confirmation of one barber's weekly takings. Requires the true/accurate
 * attestation, is confirmed by the barber's manager (never the barber, even when
 * they are also the site manager), and records text, version, who, when and the
 * exact figures covered. The barber's own payment confirmation stays separate.
 */
export async function confirmTakingsAsManager(_prev: TakingsConfirmState, formData: FormData): Promise<TakingsConfirmState> {
  const user = await requireUser()
  const barberId = Number(formData.get("barberId"))
  const weekEnding = String(formData.get("weekEnding") ?? "")
  if (!Number.isInteger(barberId) || !/^\d{4}-\d{2}-\d{2}$/.test(weekEnding)) return { ok: false, error: "Invalid request." }

  const [barber] = await db
    .select({ id: barbers.id, name: barbers.name, userId: barbers.userId, managerUserId: barbers.managerUserId, siteId: barbers.siteId })
    .from(barbers)
    .where(eq(barbers.id, barberId))
  if (!barber) return { ok: false, error: "Barber not found." }

  const values = await currentTakingsValues(barberId, weekEnding)
  const { dir, people } = await loadDirectory()
  const active = new Set(people.map((p) => p.userId))
  const check = checkTakingsManagerConfirm({
    ticked: formData.get("attested"),
    version: formData.get("attestationVersion"),
    confirmerUserId: user.id,
    confirmerIsHr: isHrUser(user),
    barberUserId: barber.userId,
    managerUserId: barber.managerUserId && active.has(barber.managerUserId) ? barber.managerUserId : null,
    siteManagerUserIds: (dir.siteManagers[barber.siteId] ?? []).map((p) => p.userId),
    ceoUserId: dir.ceo?.userId ?? null,
    takingsEntered: !!values,
  })
  if (!check.ok) return { ok: false, error: check.error }

  const blocked = await confirmationWriteBlock()
  if (blocked) return { ok: false, error: blocked }

  const actor = { id: user.id, name: user.name || user.email }
  await recordAttestationAudited(
    buildAttestation({
      scope: "takings-manager",
      recordKey: takingsKey(barberId, weekEnding),
      period: weekEnding,
      attestedByUserId: user.id,
      attestedByName: actor.name,
      attestedAt: new Date().toISOString(),
      values: values!,
    }),
    actor,
    barberId,
  )
  revalidatePath("/my-work")
  revalidatePath(`/team/takings-confirm/${barberId}`)
  return { ok: true, message: `Takings for ${barber.name} confirmed for W/E ${weekEnding}.` }
}
