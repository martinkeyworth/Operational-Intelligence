import { test } from "node:test"
import assert from "node:assert/strict"
import { checkSmart, joinDoneWhen, splitDoneWhen, smartError } from "../lib/action-smart-shared"

const base = { title: "Chase Harley Ward for signed terms", description: "Done when: signed terms on file", checklist: null, dueDate: "2026-12-29", ownerUserId: "u1" }

test("a SMART action passes", () => {
  assert.deepEqual(checkSmart(base), { ok: true, missing: [] })
})

test("each missing SMART element is reported", () => {
  const r = checkSmart({ title: "Harley", description: "Some notes", checklist: [], dueDate: null, ownerUserId: null })
  assert.equal(r.ok, false)
  assert.deepEqual(r.missing.map((m) => m.element), ["specific", "measurable", "time-bound", "owner"])
  assert.match(smartError(r), /^Not saved/)
})

test("a checklist counts as the measurable outcome", () => {
  assert.equal(checkSmart({ ...base, description: null, checklist: [{ label: "Terms signed" }] }).ok, true)
})

test("Done when round-trips through the description", () => {
  const d = joinDoneWhen("Why it matters", "Contract on file")
  assert.deepEqual(splitDoneWhen(d), { body: "Why it matters", doneWhen: "Contract on file" })
  assert.equal(joinDoneWhen("", ""), null)
})
