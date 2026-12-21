import { test } from "node:test"
import assert from "node:assert/strict"
import {
  buildPayConfirmRequestEmail,
  maskEmail,
  PAY_CONFIRM_REQUEST_KIND,
  PAY_CONFIRM_REQUEST_URL,
  planPayConfirmRequest,
  requestWeeks,
  runPayConfirmRequest,
} from "../lib/pay-confirm-request-shared"
import { KIND_POLICY } from "../lib/ceo-chase-policy-shared"
import type { PayWeekRow } from "../lib/pay-oversight-shared"

type IndState = "confirmed" | "missing" | "disputed" | "not-due"
const wk = (weekEnding: string, state: IndState, excluded = false) =>
  ({ weekEnding, individual: { state }, scope: { kind: excluded ? "excluded" : "apprentice" } }) as unknown as PayWeekRow

const JAKE_WEEKS = ["2026-10-24", "2026-10-31", "2026-11-07", "2026-11-14", "2026-11-21", "2026-11-28", "2026-12-05", "2026-12-12"]
const jakeTimeline = [
  ...JAKE_WEEKS.slice().reverse().map((w) => wk(w, "missing")),
  wk("2026-12-19", "not-due"),
  wk("2026-10-17", "confirmed"),
  wk("2026-10-10", "disputed"),
  wk("2026-10-03", "missing", true),
]
const jake = { name: "Jake Wright", loginEmail: "jjwright2308@gmail.com" }

test("week listing = only finished, in-scope, individually outstanding weeks, oldest first", () => {
  assert.deepEqual(requestWeeks(jakeTimeline), JAKE_WEEKS)
})

test("subject uses the actual outstanding count; body has the required wording and /me link", () => {
  const { subject, html } = buildPayConfirmRequestEmail("Jake Wright", JAKE_WEEKS)
  assert.equal(subject, "Please confirm your pay — 8 weeks outstanding")
  assert.match(html, /sign in and confirm these yourself\. Nobody can do it for you\./)
  assert.match(html, /Confirm pay correct/)
  assert.match(html, /Raise dispute/)
  assert.ok(html.includes(PAY_CONFIRM_REQUEST_URL))
  assert.equal(PAY_CONFIRM_REQUEST_URL, "https://v0-operational-intelligence-platfor-three.vercel.app/me")
  assert.equal((html.match(/<li>/g) ?? []).length, 8)
  assert.ok(html.includes("24 Oct 2026") && html.includes("12 Dec 2026"))
  assert.ok(!html.includes("19 Dec 2026") && !html.includes("17 Oct 2026"))
  assert.equal(buildPayConfirmRequestEmail("A", ["2026-12-12"]).subject, "Please confirm your pay — 1 week outstanding")
})

test("names are HTML-escaped", () => {
  assert.ok(!buildPayConfirmRequestEmail("<b>x</b>", JAKE_WEEKS).html.includes("<b>x</b>"))
})

test("plan refuses non-owners, missing login email and nothing outstanding", () => {
  assert.equal(planPayConfirmRequest({ isOwner: false, person: jake, weeks: jakeTimeline }).ok, false)
  assert.equal(planPayConfirmRequest({ isOwner: true, person: null, weeks: jakeTimeline }).ok, false)
  assert.equal(planPayConfirmRequest({ isOwner: true, person: { name: "X", loginEmail: null }, weeks: jakeTimeline }).ok, false)
  assert.equal(planPayConfirmRequest({ isOwner: true, person: jake, weeks: [wk("2026-12-12", "confirmed")] }).ok, false)
})

function fakeDeps(isOwner: boolean) {
  const sent: { to: string; subject: string; html: string; kind: string }[] = []
  return {
    sent,
    deps: {
      isOwner,
      loadPerson: async () => jake,
      loadWeeks: async () => jakeTimeline,
      send: async (m: { to: string; subject: string; html: string; kind: string }) => {
        sent.push(m)
        return { ok: true }
      },
      latestLogId: async () => 4242,
    },
  }
}

test("action sends exactly ONE email, only to the person's login email, kind pay-confirmation-request", async () => {
  const { sent, deps } = fakeDeps(true)
  const r = await runPayConfirmRequest(deps)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, "jjwright2308@gmail.com")
  assert.equal(sent[0].kind, PAY_CONFIRM_REQUEST_KIND)
  assert.equal(sent[0].kind, "pay-confirmation-request")
  assert.ok(!("cc" in sent[0]))
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.emailLogId, 4242)
    assert.equal(r.recipient, "jjwright2308@gmail.com")
    assert.equal(r.maskedRecipient, "jj**********@gmail.com")
    assert.deepEqual(r.weeks, JAKE_WEEKS)
  }
})

test("action is owner-only: a non-owner sends nothing and loads nothing", async () => {
  const { sent, deps } = fakeDeps(false)
  let loaded = false
  const r = await runPayConfirmRequest({ ...deps, loadPerson: async () => ((loaded = true), jake) })
  assert.equal(r.ok, false)
  assert.equal(sent.length, 0)
  assert.equal(loaded, false)
})

test("action sends nothing when no weeks are outstanding", async () => {
  const { sent, deps } = fakeDeps(true)
  const r = await runPayConfirmRequest({ ...deps, loadWeeks: async () => [wk("2026-12-12", "confirmed")] })
  assert.equal(r.ok, false)
  assert.equal(sent.length, 0)
})

test("a failed send is reported, not hidden", async () => {
  const { deps } = fakeDeps(true)
  const r = await runPayConfirmRequest({ ...deps, send: async () => ({ ok: false, error: "boom" }) })
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.error, "boom")
})

test("mask hides most of the local part", () => {
  assert.equal(maskEmail("ab@x.com"), "a***@x.com")
  assert.equal(maskEmail("bad"), "***")
})

test("kind is classified as own-item in the CEO chase policy", () => {
  assert.equal(KIND_POLICY["pay-confirmation-request"]?.decision, "own-item")
})

// --- Externally sent requests (logged manually) ---------------------------
import {
  EXTERNAL_REQUEST_ACTION,
  EXTERNAL_REQUEST_ENTITY,
  REQUEST_SOURCE_LABEL,
  mergeRequestHistory,
  runLogExternalRequest,
  validateExternalNote,
  type ExternalLogDeps,
} from "../lib/pay-confirm-request-shared"

const JAKE_NOTE =
  "Sent from HR@ Gmail, 21 Dec 2026, to Jake Wright's login email, listing the 8 weeks w/e 24 Oct-12 Dec 2026."

function logDeps(over: Partial<ExternalLogDeps> = {}) {
  const writes: { note: string; actor: { id: string; name: string } }[] = []
  const deps: ExternalLogDeps = {
    isOwner: true,
    actor: { id: "martin-id", name: "Martin Wallis-Keyworth" },
    note: JAKE_NOTE,
    personExists: async () => true,
    record: async (e) => {
      writes.push(e)
      return { id: 900, at: "2026-12-21T20:00:00.000Z" }
    },
    ...over,
  }
  return { deps, writes }
}

test("log external: owner-only — a non-owner records nothing", async () => {
  const { deps, writes } = logDeps({ isOwner: false })
  const r = await runLogExternalRequest(deps)
  assert.equal(r.ok, false)
  assert.equal(writes.length, 0)
})

test("log external: note is required and length-checked", async () => {
  for (const bad of ["", "   ", "abc", undefined, 42, "x".repeat(501)]) {
    const { deps, writes } = logDeps({ note: bad })
    const r = await runLogExternalRequest(deps)
    assert.equal(r.ok, false, `expected reject for ${String(bad).slice(0, 10)}`)
    assert.equal(writes.length, 0)
  }
  assert.deepEqual(validateExternalNote("  Sent from HR@ email,\n 21 Dec 2026 "), {
    ok: true,
    note: "Sent from HR@ email, 21 Dec 2026",
  })
})

test("log external: records who logged it and the note; returns time", async () => {
  const { deps, writes } = logDeps()
  const r = await runLogExternalRequest(deps)
  assert.ok(r.ok)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].note, JAKE_NOTE)
  assert.equal(writes[0].actor.name, "Martin Wallis-Keyworth")
  if (r.ok) {
    assert.equal(r.loggedBy, "Martin Wallis-Keyworth")
    assert.equal(r.at, "2026-12-21T20:00:00.000Z")
  }
})

test("log external: sends no email and changes no confirmation — its only dependency is record()", async () => {
  const { deps, writes } = logDeps()
  const keys = Object.keys(deps).sort()
  assert.deepEqual(keys, ["actor", "isOwner", "note", "personExists", "record"])
  await runLogExternalRequest(deps)
  assert.equal(writes.length, 1)
  assert.equal(EXTERNAL_REQUEST_ENTITY, "pay-confirmation-request")
  assert.equal(EXTERNAL_REQUEST_ACTION, "logged-external")
  assert.notEqual(EXTERNAL_REQUEST_ACTION, "confirmed")
})

test("log external: unknown person records nothing", async () => {
  const { deps, writes } = logDeps({ personExists: async () => false })
  const r = await runLogExternalRequest(deps)
  assert.equal(r.ok, false)
  assert.equal(writes.length, 0)
})

test("history: externally logged label is distinct from app-sent", () => {
  assert.notEqual(REQUEST_SOURCE_LABEL.external, REQUEST_SOURCE_LABEL.app)
  assert.match(REQUEST_SOURCE_LABEL.external, /outside the app/i)
  assert.match(REQUEST_SOURCE_LABEL.external, /logged manually/i)
})

test("history: app + external merged, most recent first; empty only when both empty", () => {
  const app = [
    { source: "app" as const, id: 10, at: "2026-12-20T10:00:00.000Z", status: "sent" },
    { source: "app" as const, id: 12, at: "2026-12-22T10:00:00.000Z", status: "failed" },
  ]
  const ext = [{ source: "external" as const, id: 900, at: "2026-12-21T20:00:00.000Z", note: JAKE_NOTE, loggedBy: "Martin" }]
  const h = mergeRequestHistory(app, ext)
  assert.deepEqual(
    h.map((x) => `${x.source}:${x.id}`),
    ["app:12", "external:900", "app:10"],
  )
  assert.equal(mergeRequestHistory([], []).length, 0)
  assert.equal(mergeRequestHistory([], ext).length, 1)
})
