import { test } from "node:test"
import assert from "node:assert/strict"
import {
  HR_SOURCE,
  SELF_SOURCE,
  auditDetail,
  completionState,
  missingPersonalDetails,
  needsSelfPrompt,
  validatePersonalDetails,
  writableChanges,
  type PersonalDetails,
} from "../lib/personal-details-shared"

const empty: PersonalDetails = {
  emergencyContactName: null,
  emergencyContactRelationship: null,
  emergencyContactPhone: null,
  homeAddress: null,
  niNumber: null,
  dateOfBirth: null,
}
const full: PersonalDetails = {
  emergencyContactName: "A Person",
  emergencyContactRelationship: "Mother",
  emergencyContactPhone: "07700 900123",
  homeAddress: "1 High St",
  niNumber: "QQ123456C",
  dateOfBirth: "2000-01-01",
}

test("missing details are flagged gaps, never pre-filled", () => {
  assert.equal(missingPersonalDetails(empty).length, 6)
  assert.deepEqual(missingPersonalDetails({ ...full, homeAddress: "  " }), ["homeAddress"])
  assert.equal(missingPersonalDetails(full).length, 0)
})

test("only active people with a login are prompted; no-login records stay HR gaps", () => {
  assert.equal(needsSelfPrompt({ hasLogin: true, active: true, details: empty }), true)
  assert.equal(needsSelfPrompt({ hasLogin: false, active: true, details: empty }), false)
  assert.equal(needsSelfPrompt({ hasLogin: true, active: false, details: empty }), false)
  assert.equal(needsSelfPrompt({ hasLogin: true, active: true, details: full }), false)
  assert.equal(completionState({ hasLogin: true, active: true, details: empty }), "awaiting-person")
  assert.equal(completionState({ hasLogin: false, active: false, details: empty }), "hr-to-complete")
  assert.equal(completionState({ hasLogin: false, active: false, details: full }), "complete")
})

test("validation: NI number, phone, date of birth", () => {
  const ok = validatePersonalDetails({ niNumber: "ab 12 34 56 c" }, "2026-12-23")
  assert.ok(ok.ok && ok.values.niNumber === "AB123456C")
  assert.equal(validatePersonalDetails({ niNumber: "GB123456A" }, "2026-12-23").ok, false)
  assert.equal(validatePersonalDetails({ niNumber: "AB123456E" }, "2026-12-23").ok, false)
  assert.equal(validatePersonalDetails({ emergencyContactPhone: "abc" }, "2026-12-23").ok, false)
  assert.equal(validatePersonalDetails({ dateOfBirth: "2027-01-01" }, "2026-12-23").ok, false)
  const blank = validatePersonalDetails({ homeAddress: "" }, "2026-12-23")
  assert.ok(blank.ok && !("homeAddress" in blank.values))
})

test("self-supplied fills only gaps; HR may correct", () => {
  const current = { ...empty, homeAddress: "Old address" }
  const values = { homeAddress: "New address", dateOfBirth: "2001-02-03" }
  assert.deepEqual(
    writableChanges(current, values, SELF_SOURCE).map((c) => c.key),
    ["dateOfBirth"],
  )
  assert.deepEqual(
    writableChanges(current, values, HR_SOURCE).map((c) => c.key),
    ["homeAddress", "dateOfBirth"],
  )
})

test("audit detail never contains the NI number", () => {
  const d = auditDetail([{ key: "niNumber", from: null, to: "QQ123456C" }])
  assert.equal(JSON.stringify(d).includes("QQ123456C"), false)
})
