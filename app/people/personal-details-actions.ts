"use server"

import { saveRegistrationExtras } from "@/lib/people/registration"
import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { canManagePayslips } from "@/lib/access-rules"
import { getBarberForUser } from "@/lib/team"
import { savePersonalDetails } from "@/lib/personal-details"
import { HR_SOURCE, PERSONAL_FIELDS, SELF_SOURCE, type PersonalKey } from "@/lib/personal-details-shared"

export type PersonalActionState = { ok: boolean; error?: string; message?: string } | null

const readInput = (fd: FormData) => {
  const input: Partial<Record<PersonalKey, string>> = {}
  for (const f of PERSONAL_FIELDS) {
    const v = fd.get(f.key)
    if (typeof v === "string") input[f.key] = v
  }
  return input
}

export async function hrSavePersonalDetails(_: PersonalActionState, fd: FormData): Promise<PersonalActionState> {
  const user = await requireUser()
  if (!canManagePayslips(user)) return { ok: false, error: "Only HR can edit personal details." }
  const barberId = Number(fd.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return { ok: false, error: "Missing record." }
  const res = await savePersonalDetails(barberId, readInput(fd), HR_SOURCE, { id: user.id, name: user.name })
  if (!res.ok) return res
  revalidatePath(`/people/${barberId}`)
  revalidatePath("/people")
  return { ok: true, message: res.changed ? `Saved ${res.changed} change${res.changed === 1 ? "" : "s"}.` : "Nothing changed." }
}

export async function selfSupplyPersonalDetails(_: PersonalActionState, fd: FormData): Promise<PersonalActionState> {
  const user = await requireUser()
  const barber = await getBarberForUser(user.id)
  if (!barber) return { ok: false, error: "We couldn't find your staff record." }
  const actor = { id: user.id, name: user.name }
  const res = await savePersonalDetails(barber.id, readInput(fd), SELF_SOURCE, actor)
  if (!res.ok) return res
  const qualifications = fd.get("qualificationsHeld")
  if (typeof qualifications === "string" && qualifications.trim()) {
    // Registration: the person may only fill their own blank qualifications (enforced in writableExtraChanges).
    const q = await saveRegistrationExtras(barber.id, { qualificationsHeld: qualifications }, SELF_SOURCE, actor)
    if (!q.ok) return { ok: false, error: q.error }
    res.changed += q.changed
  }
  revalidatePath("/my-details")
  revalidatePath("/")
  revalidatePath("/me")
  revalidatePath("/start")
  return { ok: true, message: res.changed ? "Thanks — your details are on your record." : "Nothing new to save." }
}
