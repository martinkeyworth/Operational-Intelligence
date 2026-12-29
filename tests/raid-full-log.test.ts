import { test } from "node:test"
import assert from "node:assert/strict"
import {
  ENTRY_TYPES,
  RAID_ENTRY_TYPES,
  cleanEntryType,
  countOpenRaid,
  isRaidEntry,
  raidKind,
} from "../lib/raid-entry-shared"
import { checkSmart } from "../lib/action-smart-shared"
import { buildAgenda } from "../lib/leaders-meeting/meeting-shared"
import { isOpenAction } from "../lib/numbers-shared"

test("RAID open counts agree with the shared open-action rule", () => {
  const statuses = ["Open", "In Progress", "Blocked", "Closed", "Completed", "Done", "Proposed"]
  const rows = statuses.map((status) => ({ status, entryType: "Dependency" }))
  const expected = statuses.filter((s) => isOpenAction(s)).length
  assert.equal(countOpenRaid(rows).Dependency, expected)
  assert.equal(countOpenRaid(rows).total, expected)
})

test("the log holds all four RAID types plus actions", () => {
  assert.deepEqual([...RAID_ENTRY_TYPES], ["Risk", "Assumption", "Issue", "Dependency"])
  assert.deepEqual([...ENTRY_TYPES], ["Risk", "Assumption", "Issue", "Dependency", "Action"])
})

test("new types save as themselves; unknown types still fall back to Action", () => {
  assert.equal(cleanEntryType("Assumption"), "Assumption")
  assert.equal(cleanEntryType("Dependency"), "Dependency")
  assert.equal(cleanEntryType("Issue"), "Issue")
  assert.equal(cleanEntryType("Risk"), "Risk")
  assert.equal(cleanEntryType("Bogus"), "Action")
  assert.equal(cleanEntryType(null), "Action")
})

test("existing Issues and risk-flagged actions classify exactly as before", () => {
  assert.equal(raidKind({ entryType: "Issue" }), "Issue")
  assert.equal(raidKind({ entryType: "Risk" }), "Risk")
  assert.equal(raidKind({ entryType: "Action", isRisk: true }), "Risk")
  assert.equal(raidKind({ entryType: "Action" }), null)
  assert.equal(raidKind({ entryType: null }), null)
  assert.equal(raidKind({ entryType: "Assumption" }), "Assumption")
  assert.equal(raidKind({ entryType: "Dependency" }), "Dependency")
  assert.equal(isRaidEntry({ entryType: "Action" }), false)
})

test("open RAID count = every open item of any of the four types", () => {
  const rows = [
    { entryType: "Risk", status: "Open" },
    { entryType: "Assumption", status: "In Progress" },
    { entryType: "Issue", status: "Open" },
    { entryType: "Issue", status: "Closed" },
    { entryType: "Dependency", status: "Open" },
    { entryType: "Dependency", status: "Done" },
    { entryType: "Action", status: "Open" },
    { entryType: "Action", isRisk: true, status: "Open" },
  ]
  const c = countOpenRaid(rows)
  assert.deepEqual(c, { Risk: 2, Assumption: 1, Issue: 1, Dependency: 1, total: 5 })
  assert.equal(c.total, c.Risk + c.Assumption + c.Issue + c.Dependency)
})

test("SMART gating applies to Assumptions and Dependencies the same as Issues", () => {
  const smart = {
    title: "Confirm supplier delivers clippers by January",
    description: "Done when: delivery note received",
    dueDate: "2027-01-08",
    ownerUserId: "u1",
    checklist: [],
  }
  assert.equal(checkSmart(smart).ok, true)
  const missing = checkSmart({ ...smart, dueDate: null, ownerUserId: null, description: "" })
  assert.equal(missing.ok, false)
  assert.deepEqual(missing.missing.map((m) => m.element).sort(), ["measurable", "owner", "time-bound"])
})

const action = (id: number, entryType: string, status = "Open") => ({
  id, title: `Item ${id}`, ownerName: "Luke", ownerEmail: "luke@lessthanzerobarbers.com",
  dueDate: "2027-01-05", status, escalated: false, entryType,
})

test("leaders agenda RAID section pulls through open items of all four types", () => {
  const a = buildAgenda({
    meetingDate: "2027-01-04",
    generatedAt: "2027-01-03T16:25:00Z",
    raid: [],
    actions: [
      action(1, "Risk"),
      action(2, "Assumption"),
      action(3, "Issue"),
      action(4, "Dependency"),
      action(5, "Dependency", "Closed"),
      action(6, "Action"),
    ],
    decisions: [],
    standing: [],
  })
  const raid = a.items.filter((i) => i.section === "raid")
  assert.equal(a.counts.raid, 4)
  assert.equal(raid.length, 4)
  assert.deepEqual(raid.map((i) => i.title.split(" — ")[0]).sort(), ["Assumption", "Dependency", "Issue", "Risk"])
  // Plain actions are unchanged: listed only once due (this one is due after the meeting).
  assert.equal(a.counts.actions, 0)
  // Agenda RAID count equals the shared open-RAID count.
  assert.equal(a.counts.raid, countOpenRaid([1, 2, 3, 4, 5, 6].map((n) => action(n, ["Risk", "Assumption", "Issue", "Dependency", "Dependency", "Action"][n - 1], n === 5 ? "Closed" : "Open"))).total)
})

test("no rating wording in RAID type labels", () => {
  for (const t of ENTRY_TYPES) assert.doesNotMatch(t, /critical|amber|red\b|green/i)
})
