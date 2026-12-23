"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { recordStanding } from "@/lib/nmw/standing"
import type { StandingKind, StandingSide } from "@/lib/nmw/nmw-shared"

export type StandingFormState = { ok: boolean; error?: string; message?: string }

/** Confirms one side of a standing confirmation for the terms currently on file. Dated now; no emails. */
export async function confirmStanding(_prev: StandingFormState, fd: FormData): Promise<StandingFormState> {
  const user = await requireUser()
  if (fd.get("confirmedDate")) return { ok: false, error: "Confirmations are dated when they are made and cannot be backdated." }
  if (fd.get("agree") !== "on") return { ok: false, error: "Tick the statement to confirm it." }

  const barberId = Number(fd.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return { ok: false, error: "Unknown person." }

  const res = await recordStanding(
    barberId,
    String(fd.get("kind")) as StandingKind,
    String(fd.get("side")) as StandingSide,
    { userId: user.id, isHr: isHrUser(user), name: user.name },
    String(fd.get("fingerprint") ?? ""),
  )
  if (!res.ok) return { ok: false, error: res.error }
  revalidatePath("/team")
  revalidatePath(`/hr-report/${barberId}`)
  revalidatePath("/admin/compliance/nmw")
  return { ok: true, message: "Confirmed. Recorded with today's date and time." }
}
