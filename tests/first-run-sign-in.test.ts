import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  ADMIN_SET_FALLBACK_LABEL,
  decideInvite,
  mustChangePassword,
  passwordChangeError,
  requirementForAdminSet,
  resetEmailKind,
  sendLoginInvite,
  type InviteDeps,
  type InvitePerson,
} from "../lib/auth/first-run-shared"

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8")

const person = (over: Partial<InvitePerson> = {}): InvitePerson => ({
  barberId: 17,
  name: "Jake Wright",
  recordEmail: "jake@example.com",
  userId: null,
  active: true,
  ...over,
})

function fakeDeps() {
  const calls: string[] = []
  const deps: InviteDeps = {
    saveEmailOnRecord: async (id, email) => void calls.push(`save:${id}:${email}`),
    createUser: async (name, email) => {
      calls.push(`create:${name}:${email}`)
      return { id: "u-new" }
    },
    linkPersonToUser: async (id, userId) => void calls.push(`link:${id}:${userId}`),
    recordRequirement: async (userId, id, reason) => void calls.push(`req:${userId}:${id}:${reason}`),
    requestPasswordReset: async (email) => void calls.push(`reset:${email}`),
    audit: async (summary) => void calls.push(`audit:${summary}`),
  }
  return { calls, deps }
}

// (a) Public self-registration is closed
test("(a) Better Auth sign-up endpoint is disabled", () => {
  assert.match(src("lib/auth.ts"), /disableSignUp:\s*true/)
})

test("(a) /sign-up page creates no account of any kind", () => {
  const page = src("app/sign-up/page.tsx")
  assert.doesNotMatch(page, /\bsignUp\s*[.(]|createUser|insert into|auth\.api\.(?!getSession\b)/)
  assert.match(page, /SIGN_UP_CLOSED_MESSAGE|issued by/)
})

test("(a) no client code calls signUp any more", () => {
  for (const f of ["components/auth-form.tsx", "lib/auth-client.ts", "app/sign-in/page.tsx"]) {
    assert.doesNotMatch(src(f), /signUp\s*[.(]/, f)
  }
})

// (b) Invite via the reset machinery, tied to the person record
test("(b) invite creates the login, links it to the person, then sends the reset link", async () => {
  const d = decideInvite({ person: person(), emailOwnedByOtherUser: false })
  assert.ok(d.ok && d.mode === "create")
  const { calls, deps } = fakeDeps()
  const out = await sendLoginInvite(person(), d as Extract<typeof d, { ok: true }>, deps)
  assert.deepEqual(out, { userId: "u-new", email: "jake@example.com" })
  assert.deepEqual(calls.slice(0, 4), [
    "create:Jake Wright:jake@example.com",
    "link:17:u-new",
    "req:u-new:17:invite",
    "reset:jake@example.com",
  ])
})

test("(b) invite only goes to the email on the person record", () => {
  const d = decideInvite({ person: person(), suppliedEmail: "someone-else@example.com" })
  assert.equal(d.ok, false)
})

test("(b) supplied email is saved to a record that has none before sending", async () => {
  const p = person({ recordEmail: null })
  const d = decideInvite({ person: p, suppliedEmail: " New@Example.com " })
  assert.ok(d.ok && d.mode === "create" && d.saveEmailOnRecord && d.email === "new@example.com")
  const { calls, deps } = fakeDeps()
  await sendLoginInvite(p, d as Extract<typeof d, { ok: true }>, deps)
  assert.equal(calls[0], "save:17:new@example.com")
})

test("(b) refused: no email, inactive, already signs in, email taken", () => {
  assert.equal(decideInvite({ person: person({ recordEmail: null }) }).ok, false)
  assert.equal(decideInvite({ person: person({ active: false }) }).ok, false)
  assert.equal(
    decideInvite({ person: person({ userId: "u1" }), linkedUser: { email: "jake@example.com", hasPassword: true } }).ok,
    false,
  )
  assert.equal(decideInvite({ person: person(), emailOwnedByOtherUser: true }).ok, false)
  assert.equal(decideInvite({ person: null }).ok, false)
})

test("(b) unused invite can be resent to the same linked login", () => {
  const d = decideInvite({ person: person({ userId: "u1" }), linkedUser: { email: "JAKE@example.com", hasPassword: false } })
  assert.ok(d.ok && d.mode === "resend" && d.userId === "u1")
})

test("(b) reset email uses invite wording only while an invite is live", () => {
  assert.equal(resetEmailKind([{ reason: "invite", clearedAt: null }]), "invite")
  assert.equal(resetEmailKind([{ reason: "invite", clearedAt: new Date() }]), "reset")
  assert.equal(resetEmailKind([]), "reset")
})

test("(b) the invite action uses Better Auth requestPasswordReset", () => {
  const actions = src("app/admin/people/actions.ts")
  assert.match(actions, /auth\.api\.requestPasswordReset/)
  assert.match(actions, /export async function sendSignInInvite/)
})

test("(b) admin Set password fallback still exists and is labelled as fallback", () => {
  assert.match(src("app/admin/people/actions.ts"), /export async function setUserPassword/)
  assert.match(src("components/set-password-form.tsx"), /ADMIN_SET_FALLBACK_LABEL/)
  assert.match(ADMIN_SET_FALLBACK_LABEL, /^Fallback/)
})

// (c) Forced change after an admin-set password
test("(c) admin setting someone else's password forces a change", () => {
  assert.equal(requirementForAdminSet("admin", "jake"), "admin-set")
  assert.equal(mustChangePassword([{ reason: "admin-set", clearedAt: null }]), true)
})

test("(c) existing self-set logins are unaffected", () => {
  assert.equal(mustChangePassword([]), false)
  assert.equal(mustChangePassword([{ reason: "admin-set", clearedAt: "2027-01-02T10:00:00Z" }]), false)
  assert.equal(mustChangePassword([{ reason: "invite", clearedAt: null }]), false)
  assert.equal(requirementForAdminSet("admin", "admin"), null)
})

test("(c) access gate redirects to the set-own-password screen", () => {
  const access = src("lib/access.ts")
  assert.match(access, /mustChangePassword\(await requirementsFor\(row\.id\)\)\)\s*redirect\(SET_OWN_PASSWORD_PATH\)/)
  assert.doesNotMatch(src("app/set-own-password/page.tsx"), /getAccessUser/)
})

test("(c) a reset link or first-sign-in change clears the requirement", () => {
  assert.match(src("lib/auth.ts"), /onPasswordReset[\s\S]*clearRequirement/)
  assert.match(src("app/set-own-password/actions.ts"), /clearRequirement\(session\.user\.id/)
})

test("(c) new password must differ and match", () => {
  assert.ok(passwordChangeError("", "longenough", "longenough"))
  assert.ok(passwordChangeError("old", "short", "short"))
  assert.ok(passwordChangeError("old", "longenough", "different1"))
  assert.ok(passwordChangeError("samepass1", "samepass1", "samepass1"))
  assert.equal(passwordChangeError("old", "longenough", "longenough"), null)
})
