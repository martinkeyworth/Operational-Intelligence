import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  APPROVAL_TTL_MS,
  FINAL_CONFIRM_VALUE,
  FINAL_WARNING_QUESTION,
  decideStep2,
  decodeApproval,
  encodeApproval,
  finalWarningText,
  newApproval,
} from "../lib/breach-confirm-shared"

const SECRET = "test-secret-for-breach-approval"
const now = new Date("2026-12-23T12:00:00Z")
const approval = (breachType: "fraud" | "non-fraud" = "non-fraud") =>
  newApproval(
    {
      barberId: 17,
      personName: "Test Person",
      breachType,
      value: { amountOwingPence: 12000, relatesTo: "pay", periodLabel: "Week ending 19 Dec 2026", weekEnding: "2026-12-19", reason: "Pay confirmed due but not paid over" },
      bankEvidence: null,
      approvedBy: { id: "u-hr", name: "HR Lead" },
    },
    now,
  )
const decide = (over: Partial<Parameters<typeof decideStep2>[0]> = {}) =>
  decideStep2({ token: encodeApproval(approval(), SECRET), decision: FINAL_CONFIRM_VALUE, secret: SECRET, now, actorId: "u-hr", alreadyUsed: () => false, ...over })

test("final warning uses the exact question and names the person and breach type", () => {
  assert.equal(FINAL_WARNING_QUESTION, "Are you sure you wish to initiate contract breach & termination?")
  const nf = finalWarningText(approval("non-fraud"))
  assert.equal(nf.question, FINAL_WARNING_QUESTION)
  assert.match(nf.detail, /Test Person — Non-fraud breach/)
  assert.match(nf.detail, /termination route/)
  const f = finalWarningText(approval("fraud"))
  assert.match(f.detail, /Test Person — Fraudulent payments/)
  assert.match(f.detail, /police/)
})

test("step 2 proceeds only on an explicit confirm decision", () => {
  assert.equal(decide().kind, "proceed")
  for (const decision of [null, undefined, "", "on", "true", "yes", "confirm"]) assert.equal(decide({ decision }).kind, "reject", String(decision))
})

test("cancel at step 2 never proceeds", () => {
  const d = decide({ decision: "cancel" })
  assert.equal(d.kind, "cancel")
})

test("no approval / tampered / wrong-secret approval cannot proceed", () => {
  assert.equal(decide({ token: null }).kind, "reject")
  assert.equal(decide({ token: "abc" }).kind, "reject")
  const tok = encodeApproval(approval(), SECRET)
  const [body, sig] = tok.split(".")
  const forged = JSON.parse(Buffer.from(body, "base64url").toString())
  forged.barberId = 14
  assert.equal(decide({ token: `${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}` }).kind, "reject")
  assert.equal(decide({ secret: "other" }).kind, "reject")
  assert.equal(decodeApproval(tok, "").ok, false)
})

test("expired or already-used approval cannot proceed", () => {
  assert.equal(decide({ now: new Date(now.getTime() + APPROVAL_TTL_MS + 1) }).kind, "reject")
  assert.equal(decide({ alreadyUsed: () => true }).kind, "reject")
  assert.equal(decide({ decision: "cancel", alreadyUsed: () => true }).kind, "reject")
})

// ---- Server action wiring --------------------------------------------------

const src = readFileSync(new URL("../app/hr/breach-actions.ts", import.meta.url), "utf8")
const fnBody = (name: string) => {
  const start = src.indexOf(`export async function ${name}(`)
  assert.ok(start >= 0, `${name} exists`)
  const next = src.indexOf("\nexport async function ", start + 10)
  return src.slice(start, next < 0 ? undefined : next)
}
const CREATES = ["placeBreach(", "createRouteForBreach(", "chargeForNewBreach(", "recordBreachPayment(", "markNoticeSent("]

test("step 1 (placeInBreachAction) creates no breach, route, pack or action", () => {
  const body = fnBody("placeInBreachAction")
  for (const c of CREATES) assert.ok(!body.includes(c), `step 1 must not call ${c}`)
  assert.match(body, /action: "approved"/)
  assert.match(body, /pendingApproval/)
})

test("cancel creates nothing and records the cancellation", () => {
  const body = fnBody("cancelBreachAction")
  for (const c of CREATES) assert.ok(!body.includes(c), `cancel must not call ${c}`)
  assert.match(body, /action: "cancelled"/)
})

test("step 2 creates the breach and route only after a proceed decision, audit and gates", () => {
  const body = fnBody("confirmBreachAction")
  const iDecide = body.indexOf("decideStep2(")
  const iReject = body.indexOf('d.kind === "reject"')
  const iCancel = body.indexOf('d.kind === "cancel"')
  const iUsed = body.indexOf("usedApprovalNonces(")
  const iGates = body.indexOf("breachGates(")
  const iAudit = body.indexOf('action: "final-confirmed"')
  const iPlace = body.indexOf("placeBreach(")
  const iRoute = body.indexOf("createRouteForBreach(")
  for (const [k, i] of Object.entries({ iDecide, iReject, iCancel, iUsed, iGates, iAudit, iPlace, iRoute })) assert.ok(i > 0, k)
  assert.ok(iDecide < iReject && iReject < iCancel && iCancel < iUsed && iUsed < iGates && iGates < iAudit && iAudit < iPlace && iPlace < iRoute)
})

test("only confirmBreachAction creates breaches or routes from the place flow", () => {
  const callers = src.split("\nexport async function ").filter((s) => s.includes("placeBreach("))
  assert.equal(callers.length, 1)
  assert.ok(callers[0].startsWith("confirmBreachAction("))
})

test("CEO exclusion is re-checked at both steps", () => {
  assert.match(fnBody("placeInBreachAction"), /breachExcludedBarberIds\(\)/)
  assert.match(src.slice(src.indexOf("async function breachGates"), src.indexOf("export async function placeInBreachAction")), /breachExcludedBarberIds\(\)/)
  assert.match(fnBody("confirmBreachAction"), /breachGates\(/)
})

test("UI: final confirm is a separate form and button, not a pre-ticked box", () => {
  const ui = readFileSync(new URL("../components/hr/breach-panel.tsx", import.meta.url), "utf8")
  assert.match(ui, /name="finalDecision" value="confirm-breach"/)
  assert.match(ui, /confirmBreachAction/)
  assert.match(ui, /cancelBreachAction/)
  assert.ok(!/defaultChecked/.test(ui), "no pre-ticked boxes")
  assert.ok(!/checked=\{true\}/.test(ui))
})

test("two-step code sends no email", () => {
  for (const f of ["../app/hr/breach-actions.ts", "../lib/breach-confirm-shared.ts", "../components/hr/breach-panel.tsx"]) {
    const s = readFileSync(new URL(f, import.meta.url), "utf8")
    assert.ok(!/sendEmail|from "@\/lib\/email"|resend/i.test(s), f)
  }
})
