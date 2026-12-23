import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const src = readFileSync("scripts/apply-soresby-sublet-records.mjs", "utf8")

test("records script creates Dan Boam and Scarlett Swann as inactive Soresby people with no login", () => {
  assert.match(src, /name: "Dan Boam"/)
  assert.match(src, /name: "Scarlett Swann"/)
  assert.doesNotMatch(src, /name: "Scarlet"/)
  assert.match(src, /leaving: "2026-12-24"/)
  assert.match(src, /values \(\$1, \$2, \$3, false, false, \$4\)/)
  assert.doesNotMatch(src, /insert into "?user"?/i)
  assert.doesNotMatch(src, /barber_pay_rates|apprentice_rota|\bset user_id|barbers \([^)]*user_id/)
})

test("Dan Boam's £450 is an external Tide debt, never an app invoice; gaps are flagged, not guessed", () => {
  assert.match(src, /raisedExternally: true,\s+raisedVia: "Tide",\s+status: "with-debt-recovery-agency"/)
  assert.match(src, /Debt recovery agency name unknown/)
  assert.match(src, /Tide invoice dates unknown/)
  assert.match(src, /HR to add the debt recovery agency name and the Tide invoice dates when known/)
  assert.doesNotMatch(src, /agencyName:|agency_name/)
})

test("no termination, invoice, breach or email is created", () => {
  assert.doesNotMatch(src, /insert into (termination_invoices|breaches|breach_routes|email_log|termination_invoice_payments)/)
  assert.doesNotMatch(src, /sendEmail|resend/i)
})

test("action: Luke owns and enters the record, Cosmin co-owns, due 24 Dec, never Martin as owner", () => {
  assert.match(src, /owner, owner_user_id, co_owner_user_ids/)
  assert.match(src, /'Luke Dilly', \$4, \$5/)
  assert.match(src, /\[COSMIN\]/)
  assert.match(src, /dueDate: "2026-12-24"/)
  assert.match(src, /Luke Dilly: enter and verify the details on Scarlett Swann's app record/)
  assert.match(src, /forwarding address and contact details/i)
  assert.match(src, /acknowledged in writing/)
  assert.match(src, /Dan Boam \(secondary, no due date\)/)
  assert.doesNotMatch(src, /capture.*surname/i)
})

test("dry run by default and gated on HR approval + merged-on-main for --apply", () => {
  assert.match(src, /requireMergedOnMain\("scripts\/apply-soresby-sublet-records\.mjs"\)/)
  assert.match(src, /requireHrApproval/)
  assert.match(src, /DRY RUN — rolled back/)
})
