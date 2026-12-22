import { test } from "node:test"
import assert from "node:assert/strict"
import {
  CLOSED_LOOP_ACTIONS,
  canWorkAction,
  checklistProgress,
  cleanReference,
  kpiActionDueDate,
  nextMondayAfter,
  parseChecklistText,
  toggleChecklist,
  validateExternalInstruction,
} from "../lib/closed-loop-shared"
import { ESCALATION_EMAILS, CEO_EMAIL } from "../lib/access-types"

test("next Monday after a date", () => {
  assert.equal(nextMondayAfter("2026-12-19"), "2026-12-21") // Sat
  assert.equal(nextMondayAfter("2026-12-21"), "2026-12-28") // Mon -> next Mon
  assert.equal(nextMondayAfter("2026-12-20"), "2026-12-21") // Sun
  assert.equal(kpiActionDueDate("2026-12-26"), "2026-12-28")
})

test("escalations go to the COO only, never the CEO", () => {
  assert.ok(ESCALATION_EMAILS.length > 0)
  assert.ok(!ESCALATION_EMAILS.map((e) => e.toLowerCase()).includes(CEO_EMAIL.toLowerCase()))
  assert.ok(ESCALATION_EMAILS.every((e) => e.startsWith("cosmin@")))
})

const known = new Set(["u1", "u2", "u3"])
const base = { title: "Do it", ownerUserId: "u1", dueDate: "2026-12-30", fromName: "Martin", source: "Email", receivedOn: "2026-12-21" }

test("valid instruction passes, owner dropped from co-owners", () => {
  const v = validateExternalInstruction({ ...base, coOwnerUserIds: ["u1", "u2", "u2"], checklist: "a\n\nb" }, known, "2026-12-22")
  assert.ok(v.ok)
  if (v.ok) {
    assert.deepEqual(v.value.coOwnerUserIds, ["u2"])
    assert.equal(v.value.checklist.length, 2)
  }
})

test("instruction rejects missing owner, past due date, future received date, unknown co-owner", () => {
  assert.equal(validateExternalInstruction({ ...base, ownerUserId: "zz" }, known, "2026-12-22").ok, false)
  assert.equal(validateExternalInstruction({ ...base, dueDate: "2026-12-01" }, known, "2026-12-22").ok, false)
  assert.equal(validateExternalInstruction({ ...base, receivedOn: "2026-12-25" }, known, "2026-12-22").ok, false)
  assert.equal(validateExternalInstruction({ ...base, coOwnerUserIds: ["nope"] }, known, "2026-12-22").ok, false)
  assert.equal(validateExternalInstruction({ ...base, fromName: "" }, known, "2026-12-22").ok, false)
})

test("checklist limits and toggling", () => {
  assert.equal(parseChecklistText(Array(13).fill("x").join("\n")).ok, false)
  const items = [{ label: "a", done: false }, { label: "b", done: false }]
  const t = toggleChecklist(items, 1, true, "Luke", "2026-12-22T10:00:00Z")
  assert.deepEqual(checklistProgress(t), { done: 1, total: 2 })
  assert.equal(t[1].doneBy, "Luke")
  assert.deepEqual(toggleChecklist(items, 5, true, "x", "y"), items)
})

test("only owner, co-owner or leadership can work an action", () => {
  const a = { ownerUserId: "u1", coOwnerUserIds: ["u2"] }
  assert.ok(canWorkAction({ id: "u1" }, a))
  assert.ok(canWorkAction({ id: "u2" }, a))
  assert.ok(!canWorkAction({ id: "u3" }, a))
  assert.ok(canWorkAction({ id: "u3", canViewDashboard: true }, a))
})

test("reference cleaned and capped", () => {
  assert.deepEqual(cleanReference("  "), { ok: true, value: null })
  assert.deepEqual(cleanReference(" NFRC123 "), { ok: true, value: "NFRC123" })
  assert.equal(cleanReference("x".repeat(201)).ok, false)
})

test("Part B: six dated actions; only the Barclays one is Martin's; Rossco is a joint RAID issue", () => {
  assert.equal(CLOSED_LOOP_ACTIONS.length, 6)
  for (const a of CLOSED_LOOP_ACTIONS) assert.match(a.dueDate, /^\d{4}-\d{2}-\d{2}$/)
  const martin = CLOSED_LOOP_ACTIONS.filter((a) => a.owners.includes("martin")).map((a) => a.key)
  assert.deepEqual(martin, ["barclays"])
  const r = CLOSED_LOOP_ACTIONS.find((a) => a.key === "rossco-police")!
  assert.deepEqual(r.owners, ["luke", "cosmin"])
  assert.equal(r.raid?.type, "Issue")
  const emp = CLOSED_LOOP_ACTIONS.find((a) => a.key === "employment-types")!
  assert.match(emp.title, /remaining 11/)
})
