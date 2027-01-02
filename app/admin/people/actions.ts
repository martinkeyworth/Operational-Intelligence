"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db, pool } from "@/lib/db"
import { user as userTable, barbers } from "@/lib/db/schema"
import { auth } from "@/lib/auth"
import { requireAdmin, serializeLeadAreas } from "@/lib/access"
import { AREA_KEYS, isOwnerEmail } from "@/lib/access-types"
import { audit } from "@/lib/hr-audit"
import { firstRunSchemaReady, recordRequirement } from "@/lib/auth/first-run"
import {
  decideInvite,
  normaliseEmail,
  requirementForAdminSet,
  sendLoginInvite,
  type InvitePerson,
} from "@/lib/auth/first-run-shared"

export type SetPasswordResult = { ok: boolean; error?: string; warning?: string }

/**
 * Admin-only: set a user's password immediately (no email, no reset link).
 * Hashes the new password with Better Auth's own hasher and writes it to the
 * user's credential account — creating one if the user has never had a
 * password. All existing sessions for that user are revoked so the old
 * password can't keep a session alive.
 */
export async function setUserPassword(
  formData: FormData,
): Promise<SetPasswordResult> {
  const admin = await requireAdmin()

  const userId = String(formData.get("userId") ?? "")
  const newPassword = String(formData.get("newPassword") ?? "")

  if (!userId) return { ok: false, error: "Missing user." }
  if (newPassword.length < 8) {
    return { ok: false, error: "Password must be at least 8 characters." }
  }

  // Confirm the target user exists.
  const [target] = await db
    .select({ id: userTable.id })
    .from(userTable)
    .where(eq(userTable.id, userId))
  if (!target) return { ok: false, error: "User not found." }

  const ctx = await auth.$context
  const hashed = await ctx.password.hash(newPassword)

  const accounts = await ctx.internalAdapter.findAccounts(userId)
  const credential = accounts.find((a) => a.providerId === "credential")

  if (credential) {
    await ctx.internalAdapter.updatePassword(userId, hashed)
  } else {
    // User signed up via a path that never created a credential account.
    await ctx.internalAdapter.createAccount({
      userId,
      providerId: "credential",
      accountId: userId,
      password: hashed,
    })
  }

  // Invalidate any active sessions so a previously known password / live
  // session can't continue after the reset.
  await ctx.internalAdapter.deleteUserSessions(userId)

  // Fallback only: the person must replace an admin-typed password on first
  // sign-in. Before the first-run migration this cannot be recorded, so say so.
  let warning: string | undefined
  const reason = requirementForAdminSet(admin.id, userId)
  if (reason) {
    if (await firstRunSchemaReady()) {
      await recordRequirement({ userId, reason, barberId: null, actor: { id: admin.id, name: admin.name } })
    } else {
      warning = "Password set, but the first-sign-in change can't be enforced until the first-run migration is applied."
    }
  }

  const [linked] = await db.select({ id: barbers.id }).from(barbers).where(eq(barbers.userId, userId))
  await audit({
    barberId: linked?.id ?? null,
    entity: "login",
    entityId: userId,
    action: "admin-set-password",
    summary: reason ? "Password set by an admin (must be changed on first sign-in)" : "Admin set their own password",
    detail: { userId, forcedChange: Boolean(reason) && !warning },
    actor: { id: admin.id, name: admin.name },
  })

  revalidatePath("/admin/people")
  return { ok: true, warning }
}

export type InviteResult = { ok: boolean; error?: string; email?: string }

/**
 * Admin-only: send a person a sign-in invite. Creates their login (if needed)
 * from the person record, links it to that record, and emails Better Auth's
 * password-reset link so they choose their own password. The invite only ever
 * goes to the email stored on the person record.
 */
export async function sendSignInInvite(formData: FormData): Promise<InviteResult> {
  const admin = await requireAdmin()
  if (!(await firstRunSchemaReady())) {
    return { ok: false, error: "Invites open once the first-run migration has been applied." }
  }

  const barberId = Number(formData.get("barberId"))
  if (!Number.isInteger(barberId) || barberId <= 0) return { ok: false, error: "Missing person." }
  const suppliedEmail = String(formData.get("email") ?? "")

  const { rows } = await pool.query<{
    id: number; name: string; email: string | null; user_id: string | null; active: boolean
  }>(`select id, name, email, user_id, active from barbers where id = $1`, [barberId])
  const row = rows[0]
  const person: InvitePerson | null = row
    ? { barberId: row.id, name: row.name, recordEmail: row.email, userId: row.user_id, active: row.active }
    : null

  const ctx = await auth.$context
  let linkedUser: { email: string; hasPassword: boolean } | null = null
  if (person?.userId) {
    const [u] = await db.select({ email: userTable.email }).from(userTable).where(eq(userTable.id, person.userId))
    if (u) {
      const accounts = await ctx.internalAdapter.findAccounts(person.userId)
      linkedUser = { email: u.email, hasPassword: accounts.some((a) => a.providerId === "credential" && !!a.password) }
    }
  }
  const candidate = normaliseEmail(person?.recordEmail) || normaliseEmail(suppliedEmail)
  let emailOwnedByOtherUser = false
  if (candidate && !person?.userId) {
    const existing = await pool.query(`select 1 from "user" where lower(email) = $1`, [candidate])
    const onOtherRecord = await pool.query(`select 1 from barbers where email = $1 and id <> $2`, [candidate, barberId])
    emailOwnedByOtherUser = (existing.rowCount ?? 0) > 0 || (onOtherRecord.rowCount ?? 0) > 0
  }

  const decision = decideInvite({ person, suppliedEmail, linkedUser, emailOwnedByOtherUser })
  if (!decision.ok) return { ok: false, error: decision.error }

  const actor = { id: admin.id, name: admin.name }
  try {
    const sent = await sendLoginInvite(person!, decision, {
      saveEmailOnRecord: async (id, email) => {
        await pool.query(`update barbers set email = $2 where id = $1 and email is null`, [id, email])
      },
      createUser: async (name, email) => {
        const created = await ctx.internalAdapter.createUser({ name, email, emailVerified: false })
        return { id: created.id }
      },
      linkPersonToUser: async (id, userId) => {
        await pool.query(`update barbers set user_id = $2 where id = $1 and user_id is null`, [id, userId])
      },
      recordRequirement: (userId, id, reason) => recordRequirement({ userId, reason, barberId: id, actor }),
      requestPasswordReset: async (email) => {
        await auth.api.requestPasswordReset({ body: { email, redirectTo: resetRedirectUrl() } })
      },
      audit: (summary, detail) =>
        audit({ barberId, entity: "login-invite", entityId: barberId, action: "sent", summary, detail, actor }),
    })
    revalidatePath("/admin/people")
    return { ok: true, email: sent.email }
  } catch (e) {
    console.error("[first-run] invite failed", barberId, e)
    return { ok: false, error: "The invite could not be sent. Nothing was emailed; try again." }
  }
}

function resetRedirectUrl(): string {
  const base = (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
  return base ? `${base}/reset-password` : "/reset-password"
}

/**
 * Admin-only: suspend or restore an account. Suspending blocks all access
 * (enforced in getAccessUser), revokes any live sessions immediately, and marks
 * the person's barber record inactive so they drop off weekly rosters, chases,
 * holiday and 1-2-1s. Restoring reverses all three. Owners cannot be suspended.
 */
export async function setUserSuspended(formData: FormData) {
  const admin = await requireAdmin()

  const userId = String(formData.get("userId") ?? "")
  const suspend = String(formData.get("suspend")) === "true"
  if (!userId) throw new Error("Missing user")

  const [target] = await db
    .select({ id: userTable.id, email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, userId))
  if (!target) throw new Error("User not found")
  if (isOwnerEmail(target.email)) throw new Error("Owners cannot be suspended.")

  await db
    .update(userTable)
    .set({ suspendedAt: suspend ? new Date() : null, updatedAt: new Date() })
    .where(eq(userTable.id, userId))

  // Mirror on the barber record so a suspended person is no longer chased or
  // counted; restoring reactivates it.
  await db
    .update(barbers)
    .set({ active: !suspend })
    .where(eq(barbers.userId, userId))

  if (suspend) {
    // Kill any live sessions so the block takes effect immediately, not just on
    // next login.
    const ctx = await auth.$context
    await ctx.internalAdapter.deleteUserSessions(userId)
  }

  console.log(
    `[v0] Admin ${admin.email} ${suspend ? "suspended" : "restored"} user ${userId}`,
  )

  // Access + rosters change app-wide, so refresh the whole tree.
  revalidatePath("/", "layout")
}

export async function updateUserCapabilities(formData: FormData) {
  await requireAdmin()

  const userId = String(formData.get("userId") ?? "")
  if (!userId) throw new Error("Missing user")

  // Lead-area checkboxes submit name="area:<Key>" = "on" when ticked.
  const leadAreas = serializeLeadAreas(
    AREA_KEYS.filter((key) => formData.get(`area:${key}`) === "on"),
  )

  // Checkbox fields submit "on" when ticked, absent when not.
  await db
    .update(userTable)
    .set({
      canViewDashboard: formData.get("canViewDashboard") === "on",
      isBarber: formData.get("isBarber") === "on",
      isTrainingLead: formData.get("isTrainingLead") === "on",
      isHrLead: formData.get("isHrLead") === "on",
      isSocialMedia: formData.get("isSocialMedia") === "on",
      leadAreas,
      updatedAt: new Date(),
    })
    .where(eq(userTable.id, userId))

  // Capability flags drive the nav, route access and which areas a user sees,
  // so revalidate the whole tree to keep every surface consistent.
  revalidatePath("/", "layout")
}
