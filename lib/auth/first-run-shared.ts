/**
 * First-run sign-in policy (pure, no I/O).
 *
 * - Accounts are issued by the business: public self-registration is closed.
 * - An admin invites a person from People & Access. The invite is tied to that
 *   person (barbers row) and only ever goes to the email stored on the record.
 *   The link is Better Auth's own password-reset link.
 * - A password an admin typed in (the fallback) must be changed by the person
 *   on first sign-in. People who already use their own password are untouched.
 */

export type RequirementReason = "invite" | "admin-set"

export type PasswordRequirement = {
  reason: RequirementReason
  clearedAt: Date | string | null
}

export const SIGN_UP_CLOSED_MESSAGE =
  "Accounts are issued by Less Than Zero. Ask your manager or HR to send you a sign-in invite."

export const ADMIN_SET_FALLBACK_LABEL = "Fallback: set a password yourself"

export const SET_OWN_PASSWORD_PATH = "/set-own-password"

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function normaliseEmail(raw: string | null | undefined): string {
  return String(raw ?? "").trim().toLowerCase()
}

export function isValidEmail(raw: string | null | undefined): boolean {
  const e = normaliseEmail(raw)
  return e.length > 3 && e.length <= 254 && EMAIL_RE.test(e)
}

/** Forced change applies only to a live admin-set requirement. */
export function mustChangePassword(rows: PasswordRequirement[]): boolean {
  return rows.some((r) => r.reason === "admin-set" && !r.clearedAt)
}

/** Which email wording the reset machinery should use for this user. */
export function resetEmailKind(rows: PasswordRequirement[]): "invite" | "reset" {
  return rows.some((r) => r.reason === "invite" && !r.clearedAt) ? "invite" : "reset"
}

/**
 * An admin typing a password for someone else means that person must replace
 * it. Setting your own password from the admin screen does not.
 */
export function requirementForAdminSet(adminUserId: string, targetUserId: string): RequirementReason | null {
  return adminUserId === targetUserId ? null : "admin-set"
}

export type InvitePerson = {
  barberId: number
  name: string
  recordEmail: string | null
  userId: string | null
  active: boolean
}

export type InviteDecision =
  | { ok: true; mode: "create"; email: string; saveEmailOnRecord: boolean }
  | { ok: true; mode: "resend"; email: string; userId: string }
  | { ok: false; error: string }

/**
 * Decide whether (and where) an invite may be sent.
 *
 * The invite address is always the email on the person's record. An admin may
 * supply one only when the record has none yet; it is then saved to the record
 * first. A supplied address that differs from the stored one is refused.
 */
export function decideInvite(input: {
  person: InvitePerson | null
  suppliedEmail?: string | null
  linkedUser?: { email: string; hasPassword: boolean } | null
  emailOwnedByOtherUser?: boolean
}): InviteDecision {
  const { person } = input
  if (!person) return { ok: false, error: "Person record not found." }
  if (!person.active) return { ok: false, error: "This person's record is inactive. Reactivate it before inviting them." }

  const stored = normaliseEmail(person.recordEmail)
  const supplied = normaliseEmail(input.suppliedEmail)

  if (stored && supplied && supplied !== stored) {
    return { ok: false, error: "The invite can only go to the email on this person's record." }
  }
  const email = stored || supplied
  if (!email) return { ok: false, error: "Add an email to this person's record first." }
  if (!isValidEmail(email)) return { ok: false, error: "That email address doesn't look right." }

  if (person.userId) {
    const linked = input.linkedUser
    if (!linked) return { ok: false, error: "This person's linked login could not be found." }
    if (linked.hasPassword) {
      return { ok: false, error: "This person already signs in. They can use Forgot password if needed." }
    }
    if (normaliseEmail(linked.email) !== email) {
      return { ok: false, error: "The linked login's email doesn't match the person record." }
    }
    return { ok: true, mode: "resend", email, userId: person.userId }
  }

  if (input.emailOwnedByOtherUser) {
    return { ok: false, error: "A login with this email already exists. Link it in the Team Area instead." }
  }
  return { ok: true, mode: "create", email, saveEmailOnRecord: !stored }
}

export type InviteDeps = {
  saveEmailOnRecord: (barberId: number, email: string) => Promise<void>
  createUser: (name: string, email: string) => Promise<{ id: string }>
  linkPersonToUser: (barberId: number, userId: string) => Promise<void>
  recordRequirement: (userId: string, barberId: number, reason: RequirementReason) => Promise<void>
  /** Better Auth's password-reset request (sends the set-password link). */
  requestPasswordReset: (email: string) => Promise<void>
  audit: (summary: string, detail: Record<string, unknown>) => Promise<void>
}

/** Carry out an approved invite. Returns the login it was sent for. */
export async function sendLoginInvite(
  person: InvitePerson,
  decision: Extract<InviteDecision, { ok: true }>,
  deps: InviteDeps,
): Promise<{ userId: string; email: string }> {
  let userId: string
  if (decision.mode === "create") {
    if (decision.saveEmailOnRecord) await deps.saveEmailOnRecord(person.barberId, decision.email)
    const created = await deps.createUser(person.name, decision.email)
    userId = created.id
    await deps.linkPersonToUser(person.barberId, userId)
  } else {
    userId = decision.userId
  }
  await deps.recordRequirement(userId, person.barberId, "invite")
  await deps.requestPasswordReset(decision.email)
  await deps.audit(
    decision.mode === "create" ? `Sign-in invite sent to ${decision.email}` : `Sign-in invite re-sent to ${decision.email}`,
    { barberId: person.barberId, userId, email: decision.email, mode: decision.mode },
  )
  return { userId, email: decision.email }
}

export function passwordChangeError(current: string, next: string, confirm: string): string | null {
  if (!current) return "Enter the password you were given."
  if (next.length < 8) return "Your new password must be at least 8 characters."
  if (next !== confirm) return "The new passwords don't match."
  if (next === current) return "Choose a different password from the one you were given."
  return null
}
