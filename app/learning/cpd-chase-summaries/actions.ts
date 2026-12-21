"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { audit } from "@/lib/hr-audit"
import { loadCpdConfirmActions } from "@/lib/cpd-chase"
import { CPD_SUMMARY_AUDIT_ENTITY, CPD_SUMMARY_HREF, canConfirmCpdSummary, confirmAuditEntityId } from "@/lib/cpd-chase-summary-shared"

export type ConfirmState = { ok: boolean; error?: string }

/** The owning leader confirms their own CPD chase summary action, once. */
export async function confirmCpdSummary(_prev: ConfirmState, formData: FormData): Promise<ConfirmState> {
  const user = await requireUser()
  const key = String(formData.get("key") ?? "")
  const { actions } = await loadCpdConfirmActions()
  const action = actions.find((a) => a.key === key)
  if (!action) return { ok: false, error: "That confirm action no longer exists." }
  if (action.confirmedAt) return { ok: false, error: "Already confirmed." }
  if (!canConfirmCpdSummary(user.email, action)) return { ok: false, error: "Only the leader this action belongs to can confirm it." }

  await audit({
    barberId: null,
    entity: CPD_SUMMARY_AUDIT_ENTITY,
    entityId: confirmAuditEntityId(action.runDate, action.leader.email),
    action: "confirmed",
    summary: `${action.title} — confirmed by ${user.name}`,
    detail: { runDate: action.runDate, chased: action.chased, leaderEmail: action.leader.email },
    actor: { id: user.id, name: user.name },
  })
  revalidatePath(CPD_SUMMARY_HREF)
  revalidatePath("/my-work")
  revalidatePath("/leadership/weekly")
  return { ok: true }
}
