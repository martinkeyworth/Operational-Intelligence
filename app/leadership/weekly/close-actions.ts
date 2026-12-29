"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { COO_EMAIL } from "@/lib/access-types"
import { getSubmissionStatus } from "@/lib/submissions"
import { buildPartialCloseAcceptance } from "@/lib/board-close-shared"
import { audit } from "@/lib/hr-audit"

export type AcceptCloseState = { ok: boolean; error?: string; message?: string }

/** COO accepts the close with non-financial sign-offs outstanding. */
export async function acceptPartialClose(_prev: AcceptCloseState, formData: FormData): Promise<AcceptCloseState> {
  const user = await requireUser()
  const weekEnding = String(formData.get("weekEnding") ?? "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekEnding)) return { ok: false, error: "Missing week." }
  const acceptKeys = formData.getAll("accept").map(String).filter(Boolean)

  const status = await getSubmissionStatus(weekEnding)
  const now = new Date()
  const res = buildPartialCloseAcceptance({
    outstanding: status.outstanding,
    acceptKeys,
    actor: { name: user.name, email: user.email },
    cooEmail: COO_EMAIL,
    now,
  })
  if (!res.ok) return { ok: false, error: res.error }

  const wf = await import("@/lib/weekly-workflow")
  try {
    await wf.savePartialCloseAcceptance(weekEnding, res.acceptance)
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not record the acceptance." }
  }
  await audit({
    barberId: null,
    entity: "weekly-close",
    entityId: weekEnding,
    action: "partial-close-accepted",
    summary: `COO accepted w/e ${weekEnding} with ${res.acceptance.notSignedOff.map((n) => n.label).join(", ")} not signed off`,
    detail: { ...res.acceptance },
    actor: { id: user.id, name: user.name },
  })

  if (res.stillBlockedBy.length) {
    revalidatePath("/leadership/weekly")
    return {
      ok: true,
      message: `Accepted. Still blocked by financial confirmations: ${res.stillBlockedBy.map((b) => b.label).join(", ")}.`,
    }
  }
  try {
    await wf.advanceWeeklyCadence(weekEnding)
  } catch {
    // The next cadence tick picks it up.
  }
  revalidatePath("/leadership/weekly")
  return { ok: true, message: "Accepted. The board report will generate with those sections marked not signed off." }
}
