"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { recordPayConfirmation } from "@/lib/pay-oversight"
import { audit } from "@/lib/hr-audit"
import { isIsoDate } from "@/lib/rota-shared"
import type { PaySide } from "@/lib/pay-oversight-shared"

export type PayConfirmState = { ok: boolean; message?: string; error?: string }

/** The signed-in person confirms THEIR side only; the side is checked against identity, never trusted. */
export async function confirmPaySide(_prev: PayConfirmState, formData: FormData): Promise<PayConfirmState> {
  const user = await requireUser()
  const barberId = Number(formData.get("barberId"))
  const week = String(formData.get("week") ?? "")
  const side = String(formData.get("side") ?? "") as PaySide
  if (!Number.isInteger(barberId) || barberId <= 0 || !isIsoDate(week) || (side !== "individual" && side !== "manager"))
    return { ok: false, error: "Invalid request." }

  const res = await recordPayConfirmation({ id: user.id, name: user.name }, barberId, week, side)
  if (!res.ok) return { ok: false, error: res.error }
  await audit({
    actor: { id: user.id, name: user.name },
    action: side === "individual" ? "pay-received-confirmed" : "pay-made-confirmed",
    summary: `${user.name} confirmed ${side === "individual" ? "pay received" : "payment made"} for w/e ${week}`,
    barberId,
    entity: "pay_week_confirmations",
    entityId: `${barberId}:${week}:${side}`,
    detail: { week, side },
  })
  revalidatePath("/team/pay-confirm")
  revalidatePath("/my-work")
  return { ok: true, message: "Confirmed." }
}
