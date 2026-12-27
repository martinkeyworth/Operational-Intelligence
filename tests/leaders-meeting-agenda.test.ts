import { test } from "node:test"
import assert from "node:assert/strict"
import { buildAgenda, stateOfPlay } from "../lib/leaders-meeting/meeting-shared"

const raid = (id: number, escalated: boolean, dueDate = "2026-12-20") => ({
  id, type: "I", title: `Issue ${id}`, ownerName: "Luke", ownerEmail: "luke@lessthanzerobarbers.com",
  dueDate, state: "open", severity: "high", escalated,
})
const action = (id: number, escalated: boolean, dueDate: string | null = "2026-12-28") => ({
  id, title: `Action ${id}`, ownerName: "Luke", ownerEmail: "luke@lessthanzerobarbers.com", dueDate, status: "Open", escalated,
})

test("each RAID item and action appears on the agenda once", () => {
  const a = buildAgenda({
    meetingDate: "2026-12-29",
    generatedAt: "2026-12-23T15:00:00Z",
    raid: [raid(1, true), raid(2, false), raid(3, true)],
    actions: [action(10, true), action(11, false), action(12, true, null)],
    decisions: [],
    standing: [],
  })
  const refs = a.items.map((i) => `${i.ref.kind}:${i.ref.id}`)
  assert.equal(new Set(refs).size, refs.length)
  // Every open RAID item stays in the RAID section (escalation is noted on it).
  assert.deepEqual(a.counts, { raid: 3, escalations: 2, actions: 1, decisions: 0, standing: 0 })
  assert.deepEqual(a.items.filter((i) => i.section === "escalations").map((i) => i.id).sort(), [
    "escalation:action:10", "escalation:action:12",
  ])
  assert.match(a.items.find((i) => i.id === "raid:1")!.updatesOn, /9 days overdue\); escalated to Cosmin/)
  assert.equal(stateOfPlay(a).items, 6)
})

test("RAID section equals the open RAID register, with priority and scope", () => {
  const a = buildAgenda({
    meetingDate: "2026-12-29",
    generatedAt: "2026-12-27T16:25:00Z",
    raid: [
      { ...raid(1, false), area: "Governance", siteName: "F.AF Cavendish" },
      { ...raid(2, false), state: "closed" },
    ],
    actions: [
      { ...action(199, false), entryType: "Action" },
      { ...action(200, false, "2026-12-29"), entryType: "Issue", priority: "High", area: "HR", siteName: null },
      { ...action(201, true), entryType: "Risk" },
      { ...action(202, false), entryType: "Issue", status: "Closed" },
    ],
    decisions: [],
    standing: [],
  })
  const raidSection = a.items.filter((i) => i.section === "raid")
  assert.deepEqual(raidSection.map((i) => i.ref.id).sort(), ["1", "200", "201"])
  assert.equal(a.counts.raid, 3)
  const r1 = raidSection.find((i) => i.id === "raid:1")!
  assert.equal(r1.priority, "High")
  assert.equal(r1.scope, "Governance · F.AF Cavendish")
  const i200 = raidSection.find((i) => i.id === "raid:action:200")!
  assert.equal(i200.dueDate, "2026-12-29")
  assert.equal(i200.scope, "HR · Group")
  // Plain actions stay in "Actions due", never in RAID; no "Critical" anywhere.
  assert.ok(a.items.some((i) => i.id === "action:199"))
  assert.ok(!JSON.stringify(a).toLowerCase().includes("critical"))
})
