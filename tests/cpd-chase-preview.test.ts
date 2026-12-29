import { test } from "node:test"
import assert from "node:assert/strict"
import {
  buildCpdPreview,
  buildCpdRunLog,
  canViewCpdChasePreview,
  cpdChaseRouteFor,
  fmtUkDateTime,
  nextCpdRunAt,
  previewTotals,
  type CpdPreviewInput,
} from "@/lib/cpd-chase-preview-shared"
import { CPD_KINDS, type CpdFinding } from "@/lib/cpd-chase-shared"
import { CPD_SUMMARY_KIND } from "@/lib/cpd-chase-summary-shared"

const finding = (o: Partial<CpdFinding> & Pick<CpdFinding, "barberId" | "name" | "type" | "ref">): CpdFinding => ({
  detail: "Never reviewed",
  actorEmail: null,
  managerEmail: null,
  ...o,
})
const row = (f: CpdFinding, isApprentice: boolean, h: Partial<CpdPreviewInput> = {}): CpdPreviewInput => ({
  finding: f,
  isApprentice,
  firstActorChaseAt: null,
  lastActorChaseAt: null,
  lastEscalationAt: null,
  firstChaseAt: null,
  ...h,
})

test("next run is 08:00 UK: same day before 08:00, next day after (GMT)", () => {
  assert.equal(nextCpdRunAt(new Date("2026-12-29T07:30:00Z")).toISOString(), "2026-12-29T08:00:00.000Z")
  assert.equal(nextCpdRunAt(new Date("2026-12-29T08:00:00Z")).toISOString(), "2026-12-30T08:00:00.000Z")
  assert.equal(nextCpdRunAt(new Date("2026-12-31T23:00:00Z")).toISOString(), "2027-01-01T08:00:00.000Z")
})

test("next run is 08:00 UK during BST (07:00 UTC)", () => {
  assert.equal(nextCpdRunAt(new Date("2027-07-01T12:00:00Z")).toISOString(), "2027-07-02T07:00:00.000Z")
  assert.equal(fmtUkDateTime(new Date("2027-07-02T07:00:00Z")), "2 Jul 2027, 08:00")
})

test("route: apprentice/training cases → Ravi, everyone else → Luke", () => {
  assert.equal(cpdChaseRouteFor(true).key, "ravi")
  assert.equal(cpdChaseRouteFor(true).label, "Ravi — training / apprentice")
  assert.equal(cpdChaseRouteFor(false).key, "luke")
  assert.equal(cpdChaseRouteFor(false).label, "Luke — HR / people")
})

test("preview lists each person due a chase, what for, route and actual recipient", () => {
  const runAt = new Date("2026-12-30T08:00:00Z")
  const jake = finding({ barberId: 17, name: "Jake Wright", type: "plan-missing", ref: "cpd:plan-missing:17", actorEmail: "jake@x.com", detail: "No development plan" })
  const ellis = finding({ barberId: 15, name: "Ellis Siddall", type: "plan-review-overdue", ref: "cpd:review:15:2026-12" })
  const luke = finding({ barberId: 4, name: "Luke Dilly", type: "action-overdue", ref: "cpd:action:9", actorEmail: "luke@lessthanzerobarbers.com", detail: "Course — target 2026-12-01" })
  const people = buildCpdPreview([row(jake, true), row(ellis, false), row(luke, false)], runAt)

  assert.deepEqual(people.map((p) => [p.name, p.route.key]), [["Ellis Siddall", "luke"], ["Luke Dilly", "luke"], ["Jake Wright", "ravi"]])
  const j = people.find((p) => p.barberId === 17)!
  assert.equal(j.items.length, 1)
  assert.equal(j.items[0].label, "No development plan")
  assert.equal(j.items[0].whatNeeded, "Set up a development plan (target role and actions)")
  assert.equal(j.items[0].stageText, "First chase")
  assert.equal(j.items[0].emailTo, "jake@x.com")
  // No login email → the live rule sends To Luke (HR); preview shows that.
  assert.equal(people.find((p) => p.barberId === 15)!.items[0].emailTo, "luke@lessthanzerobarbers.com")
  assert.deepEqual(previewTotals(people), { people: 3, chases: 3, luke: 2, ravi: 1 })
})

test("preview follows the live cadence: not re-chased within 7 days, escalation after 7", () => {
  const runAt = new Date("2026-12-30T08:00:00Z")
  const f = finding({ barberId: 17, name: "Jake Wright", type: "plan-missing", ref: "cpd:plan-missing:17", actorEmail: "jake@x.com" })
  const recent = new Date("2026-12-27T08:00:00Z")
  assert.equal(buildCpdPreview([row(f, true, { firstActorChaseAt: recent, lastActorChaseAt: recent, firstChaseAt: recent })], runAt).length, 0)

  const old = new Date("2026-12-22T08:00:00Z")
  const due = buildCpdPreview([row(f, true, { firstActorChaseAt: old, lastActorChaseAt: old, firstChaseAt: old })], runAt)
  assert.deepEqual(due[0].items.map((i) => i.stageText), ["Re-chase", "Escalation"])
  assert.ok(due[0].items.every((i) => i.emailTo === "jake@x.com"))
})

test("the CEO is never listed", () => {
  const f = finding({ barberId: 14, name: "Martin", type: "plan-missing", ref: "cpd:plan-missing:14", actorEmail: "martin@lessthanzerobarbers.com" })
  assert.equal(buildCpdPreview([row(f, false)], new Date("2026-12-30T08:00:00Z")).length, 0)
})

test("run log: what was sent, to whom and when, grouped by UK run date, newest first", () => {
  const log = [
    { kind: CPD_KINDS["plan-missing"].actor, recipient: "jake@x.com", subject: "Development plan — Jake Wright [cpd:plan-missing:17]", status: "sent", createdAt: new Date("2026-12-22T08:00:05Z") },
    { kind: CPD_KINDS["plan-missing"].escalation, recipient: "jake@x.com", subject: "Escalation: Development plan — Jake Wright [cpd:plan-missing:17]", status: "sent", createdAt: new Date("2026-12-29T08:00:05Z") },
    { kind: CPD_KINDS["plan-review-overdue"].actor, recipient: "luke@lessthanzerobarbers.com", subject: "Development plan — Ellis Siddall [cpd:review:15:2026-12]", status: "failed", createdAt: new Date("2026-12-29T08:00:06Z") },
    { kind: CPD_SUMMARY_KIND, recipient: "ravi@lessthanzerobarbers.com", subject: "CPD chase summary [cpd-summary:2026-12-29]", status: "sent", createdAt: new Date("2026-12-29T08:00:09Z") },
    { kind: "reminder", recipient: "x@y.com", subject: "Unrelated", status: "sent", createdAt: new Date("2026-12-29T08:00:00Z") },
  ]
  const runs = buildCpdRunLog(log)
  assert.deepEqual(runs.map((r) => r.runDate), ["2026-12-29", "2026-12-22"])
  const latest = runs[0]
  assert.equal(latest.entries.length, 3)
  assert.equal(latest.sent, 2)
  assert.equal(latest.failed, 1)
  assert.deepEqual(latest.entries.map((e) => [e.kind, e.personName, e.to]), [
    ["escalation", "Jake Wright", "jake@x.com"],
    ["chase", "Ellis Siddall", "luke@lessthanzerobarbers.com"],
    ["summary", null, "ravi@lessthanzerobarbers.com"],
  ])
  assert.equal(latest.entries[0].findingLabel, "No development plan")
  assert.equal(fmtUkDateTime(latest.entries[0].sentAt), "29 Dec 2026, 08:00")
})

test("access: HR, CPD leaders and leadership only", () => {
  assert.equal(canViewCpdChasePreview({ isHr: true, isLeader: false, canViewDashboard: false }), true)
  assert.equal(canViewCpdChasePreview({ isHr: false, isLeader: true, canViewDashboard: false }), true)
  assert.equal(canViewCpdChasePreview({ isHr: false, isLeader: false, canViewDashboard: true }), true)
  assert.equal(canViewCpdChasePreview({ isHr: false, isLeader: false, canViewDashboard: false }), false)
})
