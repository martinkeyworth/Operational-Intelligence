import { test } from "node:test"
import assert from "node:assert/strict"
import {
  CPD_SUMMARY_LEADERS,
  CPD_DELIVERY_HREF,
  MY_ACTIONS_HREF,
  buildCpdSummaryEmails,
  buildCpdConfirmActions,
  canConfirmCpdSummary,
  cadenceOutstanding,
  confirmActionTitle,
  groupChaseRuns,
  type CpdChaseLogRow,
} from "../lib/cpd-chase-summary-shared"
import { CPD_KINDS, routeCpdChase, allCpdRecipients } from "../lib/cpd-chase-shared"
import { INPUTS } from "../lib/leadership/rollup-shared"

const MARTIN = "martin@lessthanzerobarbers.com"
const RAVI = "ravi@lessthanzerobarbers.com"
const LUKE = "luke@lessthanzerobarbers.com"
const COSMIN = "cosmin@lessthanzerobarbers.com"

const at = (iso: string) => new Date(iso)
const chase = (name: string, ref: string, kind: string, iso: string): CpdChaseLogRow => ({
  subject: `Development plan — ${name} [${ref}]`,
  kind,
  createdAt: at(iso),
})

// 21 Dec first chases (no summaries), then a 29 Dec run with a re-chase + escalation each.
const LOG: CpdChaseLogRow[] = [
  chase("Jake Smith", "cpd:plan-missing:17", CPD_KINDS["plan-missing"].actor, "2026-12-21T19:20:00Z"),
  chase("Wendy Lee", "cpd:plan-review-overdue:12", CPD_KINDS["plan-review-overdue"].actor, "2026-12-21T19:20:00Z"),
  chase("Jake Smith", "cpd:plan-missing:17", CPD_KINDS["plan-missing"].actor, "2026-12-29T08:00:00Z"),
  chase("Jake Smith", "cpd:plan-missing:17", CPD_KINDS["plan-missing"].escalation, "2026-12-29T08:00:01Z"),
  chase("Wendy Lee", "cpd:plan-review-overdue:12", CPD_KINDS["plan-review-overdue"].actor, "2026-12-29T08:00:02Z"),
  chase("Wendy Lee", "cpd:plan-review-overdue:12", CPD_KINDS["plan-review-overdue"].escalation, "2026-12-29T08:00:03Z"),
  chase("New Person", "cpd:plan-missing:30", CPD_KINDS["plan-missing"].actor, "2026-12-29T08:00:04Z"),
]

test("(a) individual chase emails have no Cc and no Bcc, including the no-login fallback", () => {
  for (const stage of ["actor", "escalation"] as const) {
    const r = routeCpdChase(stage, { actorEmail: "jake@example.com" })!
    assert.deepEqual(r.cc, [])
    assert.deepEqual(r.bcc, [])
    const fb = routeCpdChase(stage, { actorEmail: null })!
    assert.equal(fb.to, LUKE)
    assert.deepEqual(fb.cc, [])
    assert.deepEqual(fb.bcc, [])
  }
})

test("(b) a run with chases sends exactly 3 summaries, one per leader, listing everyone", () => {
  const runs = groupChaseRuns(LOG)
  assert.deepEqual(runs.map((r) => r.runDate), ["2026-12-29"], "21 Dec run gets no summary")
  const run = runs[0]
  assert.equal(run.rows.length, 5)
  const emails = buildCpdSummaryEmails(run.runDate, run.rows)
  assert.equal(emails.length, 3)
  assert.deepEqual(emails.map((e) => e.to).sort(), [COSMIN, LUKE, RAVI].sort())
  for (const e of emails) {
    assert.deepEqual(e.cc, [])
    assert.deepEqual(e.bcc, [])
    assert.match(e.subject, /29 Dec 2026/)
    assert.match(e.subject, /5 chased/)
    for (const n of ["Jake Smith", "Wendy Lee", "New Person"]) assert.ok(e.html.includes(n), `${n} listed`)
    for (const s of ["First chase", "Re-chase", "Escalation"]) assert.ok(e.html.includes(s), `${s} stage shown`)
    assert.ok(e.html.includes("Set up a development plan"), "what is needed")
    assert.ok(e.html.includes("21 Dec 2026"), "since when")
    assert.ok(e.html.includes(`href="${CPD_DELIVERY_HREF}"`), "delivery-action link")
    assert.ok(e.html.includes(`href="${MY_ACTIONS_HREF}"`), "My actions link")
  }
  const jake = run.rows.filter((r) => r.name === "Jake Smith").map((r) => r.stage).sort()
  assert.deepEqual(jake, ["escalation", "re-chase"])
  assert.equal(run.rows.find((r) => r.name === "New Person")!.stage, "first")
})

test("(c) an empty run sends 0 summaries and creates 0 confirm actions", () => {
  assert.deepEqual(buildCpdSummaryEmails("2026-12-22", []), [])
  assert.deepEqual(buildCpdConfirmActions([{ runDate: "2026-12-22", chased: 0 }], new Map(), []), [])
  assert.deepEqual(groupChaseRuns(LOG.slice(0, 2)), [], "today's 21 Dec chases produce nothing")
})

const IDS = new Map([[RAVI, "u-ravi"], [LUKE, "u-luke"], [COSMIN, "u-cosmin"], [MARTIN, "u-martin"]])

test("(d) one confirm action per leader per run, owned by that leader, idempotent", () => {
  const acts = buildCpdConfirmActions([{ runDate: "2026-12-29", chased: 5 }, { runDate: "2026-12-29", chased: 5 }], IDS, [])
  assert.equal(acts.length, 3)
  assert.deepEqual(acts.map((a) => a.ownerUserIds).sort(), [["u-cosmin"], ["u-luke"], ["u-ravi"]])
  for (const a of acts) assert.equal(a.title, "Confirm CPD chase summary reviewed and being actioned - 29 Dec 2026")
  assert.equal(confirmActionTitle("2026-12-29"), acts[0].title)
})

test("(d) only that leader can confirm; confirmation is timestamped; cadence counts until confirmed", () => {
  const open = buildCpdConfirmActions([{ runDate: "2026-12-29", chased: 5 }], IDS, [])
  const ravi = open.find((a) => a.leader.email === RAVI)!
  assert.ok(canConfirmCpdSummary(RAVI, ravi))
  assert.ok(!canConfirmCpdSummary(LUKE, ravi))
  assert.ok(!canConfirmCpdSummary(COSMIN, ravi))
  assert.ok(!canConfirmCpdSummary(MARTIN, ravi))
  assert.ok(!canConfirmCpdSummary(null, ravi))
  assert.equal(cadenceOutstanding(open).length, 3)

  const when = at("2026-12-29T09:15:00Z")
  const after = buildCpdConfirmActions([{ runDate: "2026-12-29", chased: 5 }], IDS, [
    { runDate: "2026-12-29", leaderEmail: RAVI, confirmedAt: when, confirmedByUserId: "u-ravi", confirmedByName: "Ravi Bhachoo" },
  ])
  const r2 = after.find((a) => a.leader.email === RAVI)!
  assert.equal(r2.confirmedAt?.toISOString(), when.toISOString())
  assert.equal(r2.confirmedByName, "Ravi Bhachoo")
  assert.ok(!canConfirmCpdSummary(RAVI, r2), "cannot confirm twice")
  const out = cadenceOutstanding(after)
  assert.equal(out.length, 2)
  assert.ok(!out.some((a) => a.leader.email === RAVI), "confirmed drops off the cadence")
})

test("(d) the weekly leadership roll-up registers the confirm cadence input", () => {
  const i = INPUTS.find((x) => x.id === "cpd-summary-confirms")
  assert.ok(i)
  assert.equal(i!.drillHref, "/learning/cpd-chase-summaries")
})

test("(e) Martin is never a summary recipient, chase recipient or confirm-action owner", () => {
  assert.ok(!CPD_SUMMARY_LEADERS.some((l) => l.email === MARTIN))
  const run = groupChaseRuns(LOG)[0]
  for (const e of buildCpdSummaryEmails(run.runDate, run.rows)) assert.ok(![e.to, ...e.cc, ...e.bcc].includes(MARTIN))
  assert.equal(routeCpdChase("actor", { actorEmail: MARTIN }), null)
  for (const stage of ["actor", "escalation"] as const) assert.ok(!allCpdRecipients(routeCpdChase(stage, { actorEmail: null })).includes(MARTIN))
  const acts = buildCpdConfirmActions([{ runDate: "2026-12-29", chased: 5 }], IDS, [])
  assert.ok(!acts.some((a) => a.ownerUserIds.includes("u-martin") || a.leader.email === MARTIN))
})
