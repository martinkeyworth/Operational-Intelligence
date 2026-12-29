"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { londonToday } from "@/lib/pay-rates"
import {
  appendEmploymentType,
  correctEmploymentEffectiveDate,
  employmentWriteBlock,
  loadEmploymentStatuses,
} from "@/lib/people/employment-type"
import {
  canEditEmploymentType,
  validateEffectiveDateCorrection,
  validateEmploymentTypeChange,
} from "@/lib/people/employment-type-shared"

export type EmploymentFormState = { ok: boolean; error?: string; message?: string }

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

/** HR leads only. Appends an effective-dated row; never edits or deletes history. No emails or notifications. */
export async function setEmploymentType(_prev: EmploymentFormState, fd: FormData): Promise<EmploymentFormState> {
  const user = await requireUser()
  if (!canEditEmploymentType(user)) return { ok: false, error: "Only HR leads (Martin, Cosmin, Luke) can set employment type." }
  const lock = employmentWriteBlock()
  if (lock) return { ok: false, error: lock }

  const input = {
    barberId: Number(text(fd, "barberId")),
    value: text(fd, "value"),
    effectiveFrom: text(fd, "effectiveFrom"),
    reason: text(fd, "reason"),
    evidence: text(fd, "evidence"),
  }
  const today = londonToday()
  const status = (await loadEmploymentStatuses(today, [input.barberId])).get(input.barberId)
  const rows = status?.history ?? []
  const error = validateEmploymentTypeChange(rows, input, { today, actor: user })
  if (error) return { ok: false, error }

  const before = rows.filter((r) => r.effectiveFrom <= input.effectiveFrom).at(-1)?.value ?? null
  const res = await appendEmploymentType(input, before, { id: user.id, name: user.name })
  if (!res.ok) return { ok: false, error: res.error }
  revalidatePath(`/people/${input.barberId}`)
  revalidatePath("/people")
  return { ok: true, message: "Saved. The previous value stays in the history below." }
}

/**
 * HR leads only. Corrects one entry's effective date with a required reason; the
 * old date, new date, reason, who and when are written to the HR audit log with it.
 */
export async function correctEmploymentDate(_prev: EmploymentFormState, fd: FormData): Promise<EmploymentFormState> {
  const user = await requireUser()
  if (!canEditEmploymentType(user)) return { ok: false, error: "Only HR leads (Martin, Cosmin, Luke) can correct an effective date." }
  const lock = employmentWriteBlock()
  if (lock) return { ok: false, error: lock }

  const input = {
    barberId: Number(text(fd, "barberId")),
    entryId: Number(text(fd, "entryId")),
    newDate: text(fd, "newDate"),
    reason: text(fd, "reason"),
  }
  const status = (await loadEmploymentStatuses(londonToday(), [input.barberId])).get(input.barberId)
  const rows = status?.history ?? []
  const error = validateEffectiveDateCorrection(rows, input, { actor: user })
  if (error) return { ok: false, error }
  const entry = rows.find((r) => r.id === input.entryId)
  if (!entry) return { ok: false, error: "That history entry was not found for this person." }

  const res = await correctEmploymentEffectiveDate(entry, input, { id: user.id, name: user.name })
  if (!res.ok) return { ok: false, error: res.error }
  revalidatePath(`/people/${input.barberId}`)
  revalidatePath("/people")
  return { ok: true, message: "Corrected. The entry now shows the change and the audit log has the old and new dates." }
}
