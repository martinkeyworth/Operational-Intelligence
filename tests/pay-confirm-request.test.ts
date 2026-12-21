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
