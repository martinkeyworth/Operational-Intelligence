"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { londonToday } from "@/lib/pay-rates"
import { appendEmploymentType, employmentWriteBlock, loadEmploymentStatuses } from "@/lib/people/employment-type"
import { canEditEmploymentType, validateEmploymentTypeChange } from "@/lib/people/employment-type-shared"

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
