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
  const outcome = String(formData.get("outcome") ?? "confirmed")
  if (
    !Number.isInteger(barberId) || barberId <= 0 || !isIsoDate(week) ||
    (side !== "individual" && side !== "manager") || (outcome !== "confirmed" && outcome !== "disputed")
  )
    return { ok: false, error: "Invalid request." }
  const reason = outcome === "disputed" ? String(formData.get("reason") ?? "") : null

  const res = await recordPayConfirmation({ id: user.id, name: user.name }, barberId, week, side, outcome, reason)
  if (!res.ok) return { ok: false, error: res.error }
  const disputed = outcome === "disputed"
  await audit({
    actor: { id: user.id, name: user.name },
    action: disputed ? "pay-disputed" : side === "individual" ? "pay-correct-confirmed" : "pay-made-confirmed",
    summary: disputed
      ? `${user.name} disputed their pay for w/e ${week}`
      : `${user.name} confirmed ${side === "individual" ? "they were paid correctly" : "payment made"} for w/e ${week}`,
    barberId,
    entity: "pay_week_confirmations",
    entityId: `${barberId}:${week}:${side}`,
    detail: { week, side, outcome, reason: disputed ? reason?.trim().slice(0, 500) : undefined },
  })
  for (const p of ["/team/pay-confirm", "/my-work", "/me", "/this-week", "/pay-oversight", `/people/${barberId}`]) revalidatePath(p)
  return { ok: true, message: disputed ? "Dispute raised — HR will be in touch." : "Confirmed." }
}
