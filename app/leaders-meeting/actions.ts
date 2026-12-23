"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { driveUrlError, isLeaderEmail, type DocKind } from "@/lib/leaders-meeting/meeting-shared"
import { setDocLink } from "@/lib/leaders-meeting/store"

export type DocLinkState = { ok: boolean; message: string } | null

export async function linkMeetingDocument(_prev: DocLinkState, formData: FormData): Promise<DocLinkState> {
  const user = await requireUser()
  if (!isLeaderEmail(user.email)) return { ok: false, message: "Only the five leaders can link meeting documents." }
  const instanceId = Number(formData.get("instanceId"))
  const kind = String(formData.get("kind")) as DocKind
  const url = String(formData.get("url") ?? "").trim()
  if (!Number.isInteger(instanceId) || instanceId <= 0) return { ok: false, message: "Meeting not found." }
  if (kind !== "agenda" && kind !== "minutes") return { ok: false, message: "Unknown document type." }
  const bad = driveUrlError(url)
  if (bad) return { ok: false, message: bad }
  const r = await setDocLink(instanceId, kind, url, user.email, "meeting page")
  if (!r.ok) return { ok: false, message: r.error }
  revalidatePath(`/leaders-meeting/${instanceId}`)
  revalidatePath("/leaders-meeting")
  return { ok: true, message: "Link saved." }
}
