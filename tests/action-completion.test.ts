import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { statusAfterChecklist, toggleChecklist, type ChecklistItem } from "../lib/closed-loop-shared"

const items = (...done: boolean[]): ChecklistItem[] => done.map((d, i) => ({ label: `item ${i}`, done: d }))

test("fully ticked checklist closes the action", () => {
  assert.equal(statusAfterChecklist(items(true, true), "Open"), "Closed")
  assert.equal(statusAfterChecklist(items(true, true), "In Progress"), "Closed")
  assert.equal(statusAfterChecklist(items(true, true), "Blocked"), "Closed")
})

test("partly ticked checklist leaves an open action alone", () => {
  assert.equal(statusAfterChecklist(items(true, false), "Open"), null)
  assert.equal(statusAfterChecklist(items(false, false), "In Progress"), null)
})

test("unticking an item on a closed action reopens it", () => {
  assert.equal(statusAfterChecklist(items(true, false), "Closed"), "In Progress")
})

test("closed + fully ticked and empty checklists do nothing", () => {
  assert.equal(statusAfterChecklist(items(true, true), "Closed"), null)
  assert.equal(statusAfterChecklist([], "Open"), null)
  assert.equal(statusAfterChecklist([], "Closed"), null)
})

test("Martin's Barclays action (#189) sequence ends Closed", () => {
  // Audit 955-958 on 24 Dec 2026: tick A, untick A, tick B, tick A.
  let list = items(false, false)
  let status = "Open"
  const step = (index: number, done: boolean) => {
    list = toggleChecklist(list, index, done, "Martin Wallis-Keyworth", "2026-12-24T09:04:57Z")
    status = statusAfterChecklist(list, status) ?? status
  }
  step(0, true)
  assert.equal(status, "Open")
  step(0, false)
  step(1, true)
  assert.equal(status, "Open")
  step(0, true)
  assert.equal(status, "Closed")
})

test("every action status writer refreshes all to-do views", () => {
  for (const f of ["app/actions/closed-loop.ts", "app/actions/governance.ts", "app/functions/log-actions.ts"]) {
    assert.match(readFileSync(f, "utf8"), /revalidatePath\("\/", "layout"\)/, f)
  }
})

test("My actions skips closed actions", () => {
  assert.match(readFileSync("lib/routing/server.ts", "utf8"), /a\.status === "Closed"/)
})
