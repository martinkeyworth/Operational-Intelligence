import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { checkSiteConfirmSubletting, sublettingEntryFor } from "../lib/confirmation-rules-shared"
import { decideStandardConfirm } from "../lib/confirm-exceptions-shared"

const governance = readFileSync("app/actions/governance.ts", "utf8")
const dialog = readFileSync("components/confirm-site-dialog.tsx", "utf8")

function confirmSiteWeekBody(): string {
  const start = governance.indexOf("export async function confirmSiteWeek(")
  assert.ok(start > 0, "confirmSiteWeek not found")
  const end = governance.indexOf("\n}\n", start)
  return governance.slice(start, end)
}

test("confirmSiteWeek returns rule refusals instead of throwing them (production masks thrown messages)", () => {
  const body = confirmSiteWeekBody()
  assert.equal(/\bthrow\b/.test(body), false, "confirmSiteWeek must not throw rule refusals")
  assert.match(body, /return \{ ok: false, error: subCheck\.error \}/)
  assert.match(body, /return \{ ok: false, error: overrideDecision\.error \}/)
  assert.match(body, /return \{ ok: true \}/)
})

test("the standard dialog shows the refusal inline and only closes on success", () => {
  assert.match(dialog, /const res = await confirmSiteWeek\(formData\)/)
  assert.match(dialog, /if \(!res\.ok\)/)
  assert.match(dialog, /setError\(res\.error\)/)
  assert.match(dialog, /role="alert"/)
})

test("Cavendish with no subletting row is refused with the existing wording, 0 is allowed", () => {
  const missing = checkSiteConfirmSubletting("F.AF Cavendish", sublettingEntryFor(null))
  assert.equal(missing.ok, false)
  if (!missing.ok) assert.match(missing.error, /Enter this week's subletting value before confirming/)
  assert.equal(checkSiteConfirmSubletting("F.AF Cavendish", sublettingEntryFor({ amount: "0" })).ok, true)
  assert.equal(checkSiteConfirmSubletting("LTZ Soresby", sublettingEntryFor(null)).ok, true)
})

test("the override-flag rule is unchanged: a non-manager still cannot clear it", () => {
  const active = {
    id: 1,
    siteId: 2,
    weekEnding: "2027-01-02",
    actorName: "COO",
    actorEmail: "coo@example.com",
    figuresTotalPence: 0,
    exceptions: [],
    note: null,
    createdAt: "2027-01-03T00:00:00Z",
  }
  assert.equal(decideStandardConfirm({ activeOverride: active, confirmerIsSiteManager: false }).ok, false)
  assert.equal(decideStandardConfirm({ activeOverride: active, confirmerIsSiteManager: true }).ok, true)
})
