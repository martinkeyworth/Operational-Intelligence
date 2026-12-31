"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { audit } from "@/lib/hr-audit"
import { canConfirmAreaWeek } from "@/lib/lead-routing-shared"
import { CADENCE_SEED, validateMinimum } from "@/lib/social/cadence-shared"
import { socialWriteBlock, updateCadenceMinimum } from "@/lib/social/store"

export type CadenceSaveState = { ok: boolean; message: string } | null

/** Mario (Marketing lead) edits the weekly minimums; owners (Martin/Cosmin) may too as oversight. */
export async function saveCadenceMinimum(_prev: CadenceSaveState, form: FormData): Promise<CadenceSaveState> {
  const user = await requireUser()
  if (!canConfirmAreaWeek(user, "Marketing")) return { ok: false, message: "Only the Marketing lead or an owner can change cadence minimums." }

  const brand = String(form.get("brand") ?? "")
  const contentType = String(form.get("contentType") ?? "")
  const seed = CADENCE_SEED.find((s) => s.brand === brand && s.contentType === contentType)
  if (!seed) return { ok: false, message: "Unknown cadence row." }

  const parsed = validateMinimum(String(form.get("weeklyMinimum") ?? ""))
  if (!parsed.ok) return { ok: false, message: parsed.reason }

  const block = await socialWriteBlock()
  if (block) return { ok: false, message: block }

  const res = await updateCadenceMinimum({ brand: seed.brand, contentType: seed.contentType, value: parsed.value, actorName: user.name })
  if (!res.changed) return { ok: true, message: "No change." }
  await audit({
    barberId: null,
    entity: "social-cadence",
    entityId: `${seed.brand}:${seed.contentType}`,
    action: "minimum-changed",
    summary: `Weekly minimum ${seed.brand} ${seed.contentType}: ${res.before ?? "blank"} -> ${parsed.value ?? "blank"}`,
    detail: { brand: seed.brand, contentType: seed.contentType, before: res.before, after: parsed.value },
    actor: { id: user.id, name: user.name },
  })
  revalidatePath("/social")
  return { ok: true, message: "Saved." }
}
