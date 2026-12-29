"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { canonicalSiteIds } from "@/lib/canonical-sites-shared"
import { savePersonalDetails } from "@/lib/personal-details"
import { HR_SOURCE, PERSONAL_FIELDS, type PersonalKey } from "@/lib/personal-details-shared"
import {
  completeRegistration,
  createRegistration,
  loadRegistrationOptions,
  registrationWriteBlock,
  saveRegistrationExtras,
} from "@/lib/people/registration"
import {
  canEditRegistrationDetails,
  canStartRegistration,
  registrationHref,
  validateStep1,
  type Step1Field,
} from "@/lib/people/registration-shared"

export type Step1State =
  | { ok: true; barberId: number; next: string }
  | { ok: false; error?: string; errors?: Partial<Record<Step1Field, string>> }
  | null

export async function startRegistration(_: Step1State, fd: FormData): Promise<Step1State> {
  const user = await requireUser()
  if (!canStartRegistration(user)) return { ok: false, error: "Only HR and leaders can register a new person." }
  const lock = registrationWriteBlock()
  if (lock) return { ok: false, error: lock }

  const { sites, managers } = await loadRegistrationOptions()
  const raw = Object.fromEntries(
    (["fullName", "employmentType", "siteId", "managerUserId", "startDate"] as const).map((k) => [k, String(fd.get(k) ?? "")]),
  )
  const v = validateStep1(raw, { siteIds: canonicalSiteIds(sites), managerIds: managers.map((m) => m.id) })
  if (!v.ok) return { ok: false, errors: v.errors }

  const res = await createRegistration(v.values, { id: user.id, name: user.name })
  if (!res.ok) return { ok: false, error: res.error }
  revalidatePath("/people")
  return {
    ok: true,
    barberId: res.barberId,
    next: canEditRegistrationDetails(user) ? registrationHref(res.barberId) : `/people/${res.barberId}`,
  }
}

export type Step2State = { ok: boolean; error?: string; message?: string; completed?: boolean } | null

export async function saveRegistrationStep2(_: Step2State, fd: FormData): Promise<Step2State> {
  const user = await requireUser()
  if (!canEditRegistrationDetails(user)) return { ok: false, error: "Only HR can enter personal details." }
  const lock = registrationWriteBlock()
  if (lock) return { ok: false, error: lock }
  const barberId = Number(fd.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return { ok: false, error: "Missing record." }
  const actor = { id: user.id, name: user.name }

  const personal: Partial<Record<PersonalKey, string>> = {}
  for (const f of PERSONAL_FIELDS) {
    const v = fd.get(f.key)
    if (typeof v === "string") personal[f.key] = v
  }
  const p = await savePersonalDetails(barberId, personal, HR_SOURCE, actor)
  if (!p.ok) return p
  const e = await saveRegistrationExtras(
    barberId,
    {
      qualificationsHeld: String(fd.get("qualificationsHeld") ?? ""),
      rightToWorkSeen: String(fd.get("rightToWorkSeen") ?? ""),
      rightToWorkSeenOn: String(fd.get("rightToWorkSeenOn") ?? ""),
      trainingRequirement: String(fd.get("trainingRequirement") ?? ""),
    },
    HR_SOURCE,
    actor,
  )
  if (!e.ok) return { ok: false, error: e.error }

  revalidatePath(registrationHref(barberId))
  revalidatePath(`/people/${barberId}`)
  revalidatePath("/people")
  const changed = p.changed + e.changed
  const saved = changed ? `Saved ${changed} change${changed === 1 ? "" : "s"}.` : "Nothing new to save."

  if (fd.get("intent") !== "complete") return { ok: true, message: `${saved} Registration is still incomplete until every field is supplied.` }
  const done = await completeRegistration(barberId, actor)
  if (!done.ok) return { ok: false, error: `${saved} ${done.error}` }
  revalidatePath(registrationHref(barberId))
  return { ok: true, completed: true, message: "Registration complete." }
}
