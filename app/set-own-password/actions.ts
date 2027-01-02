"use server"

import { headers } from "next/headers"
import { auth } from "@/lib/auth"
import { audit } from "@/lib/hr-audit"
import { clearRequirement, requirementsFor } from "@/lib/auth/first-run"
import { mustChangePassword, passwordChangeError } from "@/lib/auth/first-run-shared"

export type ChangeOwnPasswordResult = { ok: boolean; error?: string }

/** Replace an admin-set password with the person's own. Only ever acts on the signed-in user. */
export async function changeOwnPassword(formData: FormData): Promise<ChangeOwnPasswordResult> {
  const h = await headers()
  const session = await auth.api.getSession({ headers: h })
  if (!session?.user) return { ok: false, error: "Your session has ended. Sign in again." }

  const current = String(formData.get("currentPassword") ?? "")
  const next = String(formData.get("newPassword") ?? "")
  const confirm = String(formData.get("confirmPassword") ?? "")
  const invalid = passwordChangeError(current, next, confirm)
  if (invalid) return { ok: false, error: invalid }

  if (!mustChangePassword(await requirementsFor(session.user.id))) return { ok: true }

  try {
    await auth.api.changePassword({
      headers: h,
      body: { currentPassword: current, newPassword: next, revokeOtherSessions: true },
    })
  } catch {
    return { ok: false, error: "That isn't the password you were given. Check it and try again." }
  }

  await clearRequirement(session.user.id, "changed-on-first-sign-in")
  await audit({
    barberId: null,
    entity: "login",
    entityId: session.user.id,
    action: "own-password-set",
    summary: "Replaced an admin-set password on first sign-in",
    detail: { userId: session.user.id },
    actor: { id: session.user.id, name: session.user.name },
  })
  return { ok: true }
}
