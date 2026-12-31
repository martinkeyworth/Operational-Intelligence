import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { COO_EMAIL } from "../lib/access-types"
import {
  OVERRIDE_ATTESTATION_TEXT,
  OVERRIDE_ATTESTATION_VERSION,
  OVERRIDE_STATE_LABEL,
  clearanceAuditRecord,
  confirmationItemState,
  decideStandardConfirm,
  flagClearingItem,
  overrideAccess,
  overrideAuditRecord,
  parseExceptionsInput,
  planOverride,
  poundsToPence,
  weekConfirmationState,
  type ActiveOverride,
  type OverrideInput,
} from "../lib/confirm-exceptions-shared"

const COO_ID = "BxyGXuzBEpMiUXgT8TvB6lnoF7HWpIaB"
const ROSSCO_ID = "rossco-user-id"
const CAVENDISH = 2
const NOTE = "Cosmin confirmed as the manager didn't, and he didn't send the money either. RTB £119 not received from Rossco."

const cooAccess = { actorEmail: COO_EMAIL, actorUserId: COO_ID, siteManagerUserIds: [ROSSCO_ID], actorManagesSite: false }
const facts = {
  confirmed: false,
  hasActiveOverride: false,
  figuresPresent: true,
  sublettingOk: true,
  weekEnded: true,
  reportSent: false,
}

function cavendishInput(over: Partial<OverrideInput> = {}): OverrideInput {
  const parsed = parseExceptionsInput([{ type: "RTB_NOT_RECEIVED", amount: "119", note: NOTE }])
  assert.ok(parsed.ok)
  return {
    access: cooAccess,
    attestationTicked: true,
    attestationVersion: OVERRIDE_ATTESTATION_VERSION,
    figuresTotalPence: 29700,
    exceptions: parsed.exceptions,
    socialActivityAttested: false,
    note: NOTE,
    facts,
    ...over,
  }
}

function active(weekEnding = "2027-01-02"): ActiveOverride {
  return {
    id: 1,
    siteId: CAVENDISH,
    weekEnding,
    actorName: "Cosmin Sustar",
    actorEmail: COO_EMAIL,
    figuresTotalPence: 29700,
    exceptions: [{ type: "RTB_NOT_RECEIVED", amountPence: 11900, note: NOTE }],
    note: NOTE,
    createdAt: "2027-01-03T10:00:00.000Z",
  }
}

// --- access ---------------------------------------------------------------------

test("only the COO can use the override", () => {
  assert.deepEqual(overrideAccess(cooAccess), { ok: true })
  assert.equal(overrideAccess({ ...cooAccess, actorEmail: "COSMIN@LessThanZeroBarbers.com " }).ok, true)
  for (const email of ["martin@lessthanzerobarbers.com", "luke@lessthanzerobarbers.com", "rossco@example.com", null, ""])
    assert.equal(overrideAccess({ ...cooAccess, actorEmail: email }).ok, false, String(email))
})

test("the site manager cannot use it for their own week", () => {
  const rossco = { actorEmail: "rossco@example.com", actorUserId: ROSSCO_ID, siteManagerUserIds: [ROSSCO_ID], actorManagesSite: true }
  assert.equal(overrideAccess(rossco).ok, false)
  assert.equal(planOverride(cavendishInput({ access: rossco })).ok, false)
  // Even the COO cannot override a site he manages himself (e.g. Soresby).
  assert.equal(overrideAccess({ ...cooAccess, siteManagerUserIds: [COO_ID] }).ok, false)
  assert.equal(overrideAccess({ ...cooAccess, actorManagesSite: true }).ok, false)
})

// --- exceptions -----------------------------------------------------------------

test("RTB_NOT_RECEIVED requires a pence-exact positive amount", () => {
  for (const amount of [undefined, "", "0", "-5", "abc", "1.234", "12.3.4"])
    assert.equal(parseExceptionsInput([{ type: "RTB_NOT_RECEIVED", amount }]).ok, false, String(amount))
  const r = parseExceptionsInput([{ type: "RTB_NOT_RECEIVED", amount: "£1,119.5" }])
  assert.ok(r.ok)
  assert.equal(r.exceptions[0].amountPence, 111950)
  assert.equal(poundsToPence("0.1"), 10)
  assert.equal(poundsToPence("119.07"), 11907)
  assert.equal(parseExceptionsInput([{ type: "NOT_A_TYPE" }]).ok, false)
})

test("an override needs at least one money exception", () => {
  const r = planOverride(cavendishInput({ exceptions: [] }))
  assert.equal(r.ok, false)
})

test("the override never asserts money collected; social unticked becomes an exception", () => {
  const r = planOverride(cavendishInput())
  assert.ok(r.ok)
  assert.equal(r.assertions.moneyCollected, false)
  assert.equal(r.assertions.figuresAsEntered, true)
  assert.equal(r.assertions.socialActivityAttested, false)
  assert.ok(r.exceptions.some((e) => e.type === "SOCIAL_NOT_ATTESTED"))
  assert.doesNotMatch(OVERRIDE_ATTESTATION_TEXT, /I (confirm|attest) (that )?(the )?money (has been|was) collected/i)
  const withSocial = planOverride(cavendishInput({ socialActivityAttested: true }))
  assert.ok(withSocial.ok)
  assert.equal(withSocial.assertions.socialActivityAttested, true)
  assert.ok(!withSocial.exceptions.some((e) => e.type === "SOCIAL_NOT_ATTESTED"))
})

test("attestation must be ticked at the current version", () => {
  assert.equal(planOverride(cavendishInput({ attestationTicked: false })).ok, false)
  assert.equal(planOverride(cavendishInput({ attestationVersion: "old" })).ok, false)
})

// --- first real case (expressed, not stored) -------------------------------------

test("expresses the Cavendish w/e 2 Jan 2027 and 26 Dec 2026 cases exactly", () => {
  for (const week of ["2027-01-02", "2026-12-26"]) {
    const plan = planOverride(cavendishInput())
    assert.ok(plan.ok)
    assert.equal(plan.figuresTotalPence, 29700)
    const rtb = plan.exceptions.find((e) => e.type === "RTB_NOT_RECEIVED")
    assert.equal(rtb?.amountPence, 11900)
    assert.equal(plan.note, NOTE)
    const audit = overrideAuditRecord({
      ...active(week),
      assertions: plan.assertions,
      attestationVersion: plan.attestationVersion,
      siteName: "F.AF Cavendish",
    })
    assert.equal(audit.entityId, `site-week:2:${week}`)
    assert.equal(audit.detail.confirmerEmail, COO_EMAIL)
    assert.equal(audit.detail.assertions.moneyCollected, false)
    assert.match(audit.summary, /RTB not received £119\.00/)
  }
})

// --- locked weeks + existing rules ----------------------------------------------

test("locked weeks stay locked", () => {
  assert.equal(planOverride(cavendishInput({ facts: { ...facts, reportSent: true } })).ok, false)
  assert.equal(planOverride(cavendishInput({ facts: { ...facts, confirmed: true } })).ok, false)
  assert.equal(planOverride(cavendishInput({ facts: { ...facts, confirmed: true, hasActiveOverride: true } })).ok, false)
  assert.equal(planOverride(cavendishInput({ facts: { ...facts, weekEnded: false } })).ok, false)
  assert.equal(planOverride(cavendishInput({ facts: { ...facts, figuresPresent: false } })).ok, false)
  assert.equal(planOverride(cavendishInput({ facts: { ...facts, sublettingOk: false } })).ok, false)
})

test("standard confirmation is unchanged when there is no override", () => {
  assert.deepEqual(decideStandardConfirm({ activeOverride: null, confirmerIsSiteManager: false }), { ok: true, clearsOverride: false })
  assert.deepEqual(decideStandardConfirm({ activeOverride: null, confirmerIsSiteManager: true }), { ok: true, clearsOverride: false })
  const plain = confirmationItemState({ confirmed: false, takingsSubmitted: true, activeOverride: null, plainDetail: "Not confirmed" })
  assert.deepEqual(plain, { submitted: false, awaitingConfirmation: true, exceptionFlag: false, detail: "Not confirmed" })
})

// --- flag in close / board outputs ----------------------------------------------

test("an overridden week feeds the close as submitted but carries the red flag", () => {
  const item = confirmationItemState({ confirmed: true, takingsSubmitted: true, activeOverride: active(), plainDetail: "Confirmed" })
  assert.equal(item.submitted, true)
  assert.equal(item.awaitingConfirmation, false)
  assert.equal(item.exceptionFlag, true)
  assert.match(item.detail, new RegExp(OVERRIDE_STATE_LABEL))
  assert.equal(weekConfirmationState({ confirmed: true, activeOverride: active() }), "confirmed-with-exceptions")
  // The manager's own confirmation stays outstanding (for the flag), not as a close blocker.
  const prompt = flagClearingItem(active(), "F.AF Cavendish")
  assert.equal(prompt.siteId, CAVENDISH)
  assert.match(prompt.label, /clear the COO override flag/)
})

test("close and board outputs consume the flag", () => {
  const submissions = readFileSync("lib/submissions.ts", "utf8")
  assert.match(submissions, /exceptionFlags:/)
  assert.match(submissions, /confirmationItemState\(/)
  const boardClose = readFileSync("lib/board-close.ts", "utf8")
  assert.match(boardClose, /exceptionFlags:\s*status\.exceptionFlags/)
  for (const page of ["app/reports/submissions/page.tsx", "app/sites/[id]/page.tsx", "app/leadership/weekly/page.tsx"])
    assert.match(readFileSync(page, "utf8"), /OverrideFlagBadge/, page)
})

// --- clearing -------------------------------------------------------------------

test("the flag clears only on the site manager's standard confirmation", () => {
  assert.equal(decideStandardConfirm({ activeOverride: active(), confirmerIsSiteManager: false }).ok, false)
  assert.deepEqual(decideStandardConfirm({ activeOverride: active(), confirmerIsSiteManager: true }), { ok: true, clearsOverride: true })
  // After clearing there is no active override: the week is plainly confirmed, no flag.
  const after = confirmationItemState({ confirmed: true, takingsSubmitted: true, activeOverride: null, plainDetail: "Confirmed" })
  assert.equal(after.exceptionFlag, false)
  assert.equal(after.submitted, true)
})

test("the override record is preserved in audit after clearing", () => {
  const clear = clearanceAuditRecord({
    overrideId: 1,
    siteId: CAVENDISH,
    siteName: "F.AF Cavendish",
    weekEnding: "2027-01-02",
    clearedByName: "Rossco McKay",
    clearedAt: "2027-01-05T09:00:00.000Z",
  })
  assert.equal(clear.action, "override-cleared")
  assert.match(clear.summary, /kept in history/)
  const sql = readFileSync("scripts/confirm-with-exceptions.sql", "utf8")
  assert.match(sql, /create table if not exists/i)
  assert.match(sql, /before update or delete on site_confirmation_overrides\b/i)
  assert.match(sql, /before update or delete on site_confirmation_override_clearances\b/i)
  assert.doesNotMatch(sql, /^\s*delete from/im)
})
