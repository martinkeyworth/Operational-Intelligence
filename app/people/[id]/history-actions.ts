"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { londonToday } from "@/lib/pay-rates"
import { appendHistoryEntry, historyWriteBlock, loadHistoryEditor } from "@/lib/people/history-editor"
import { canEditHistory, validateHistoryEntry } from "@/lib/people/history-editor-shared"

export type HistoryFormState = { ok: boolean; error?: string; message?: string }

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()

/** HR leads only. Appends a past-dated row; never edits, deletes, or changes today's value. No emails. */
export async function recordHistoryEntry(_prev: HistoryFormState, fd: FormData): Promise<HistoryFormState> {
  const user = await requireUser()
  if (!canEditHistory(user)) return { ok: false, error: "Only HR leads (Martin, Cosmin, Luke) can record history." }
  const lock = historyWriteBlock()
  if (lock) return { ok: false, error: lock }

  const input = {
    barberId: Number(text(fd, "barberId")),
    attr: text(fd, "attr"),
    value: text(fd, "value"),
    effectiveFrom: text(fd, "effectiveFrom"),
    dateEvidenced: fd.get("dateEvidenced") === "on",
    basis: text(fd, "basis"),
    evidence: text(fd, "evidence"),
    reason: text(fd, "reason"),
  }
  const data = Number.isInteger(input.barberId) && input.barberId > 0 ? await loadHistoryEditor(input.barberId) : null
  if (!data) return { ok: false, error: "Unknown person, or people history is not available." }

  const error = validateHistoryEntry(data.rows, input, {
    today: londonToday(),
    actor: user,
    targetUserId: data.targetUserId,
    options: data.options,
    live: data.live,
  })
  if (error) return { ok: false, error }

  const res = await appendHistoryEntry(input, data, { id: user.id, name: user.name })
  if (!res.ok) return { ok: false, error: res.error }
  revalidatePath(`/people/${input.barberId}`)
  revalidatePath("/admin/compliance/nmw")
  return { ok: true, message: "Recorded as a historical entry. It shows today's date as when it was recorded." }
}
