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
  assert.deepEqual(a.counts, { raid: 1, escalations: 4, actions: 1, decisions: 0, standing: 0 })
  assert.deepEqual(a.items.filter((i) => i.section === "escalations").map((i) => i.id).sort(), [
    "escalation:action:10", "escalation:action:12", "escalation:raid:1", "escalation:raid:3",
  ])
  assert.match(a.items.find((i) => i.id === "escalation:raid:1")!.updatesOn, /9 days overdue/)
  assert.equal(stateOfPlay(a).items, 6)
})
