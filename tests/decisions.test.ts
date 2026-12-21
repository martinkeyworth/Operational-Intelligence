import { test } from "node:test"
import assert from "node:assert/strict"
import {
  CADENCE_OWNER,
  CEO,
  COSMIN,
  ESCALATE_AFTER_DAYS,
  LUKE,
  MARIO,
  MARTIN,
  LIVE_SEED_LABEL,
  NOTIFY_KIND,
  groupNoticesByRecipient,
  planNotices,
  RAVI,
  boardSummary,
  cadenceQueue,
  decide,
  factConfirmed,
  notificationPlan,
  resolveSubItem,
  setDecideBy,
  stalled,
  viewAll,
  viewDecision,
  type Decision,
  type DecisionEvent,
} from "../lib/decisions/decision-shared"
import {
  BOOKSY_SNAPSHOT_21_DEC,
  CONVERSIONS,
  HIRE_DECISION_FACTS,
  HIRE_THRESHOLD_PCT,
  HIRE_WATCH_PCT,
  JAKE_TOTAL_ALTERNATIVES,
  DEFAULT_DECIDE_BY,
  HIRE_CALL_DECISION,
  PIPELINE_DECIDED_EVENT,
  SEED_DECISIONS,
  hireTriggered,
} from "../lib/decisions/seed-shared"

const at = (ymd: string) => new Date(`${ymd}T12:00:00Z`)
const base: Decision = {
  id: "t1",
  kind: "one-off",
  area: "HR",
  title: "Test",
  question: "Approve?",
  options: [
    { id: "approve", label: "Approve" },
    { id: "reject", label: "Reject" },
  ],
  facts: [{ label: "x", value: "1", source: { kind: "fact-pack", key: "group.revenue" } }],
  ownerEmails: [LUKE],
  decideBy: "2026-12-24",
  consequence: "Nothing happens",
  origin: "test",
}
const seed = (id: string) => SEED_DECISIONS.find((d) => d.id === id)!

test("decision carries every required field", () => {
  const v = viewDecision(base, [], at("2026-12-21"))
  for (const k of ["question", "options", "facts", "ownerEmails", "decideBy", "consequence"] as const) assert.ok(v[k] !== undefined, k)
  assert.equal(v.status, "pending")
  assert.ok(factConfirmed(v.facts[0]))
})

test("facts not in the fact pack are labelled unconfirmed or missing", () => {
  for (const d of SEED_DECISIONS)
    for (const f of d.facts) if (f.value === null) assert.equal(f.source.kind, "missing", `${d.id}: ${f.label}`)
  assert.equal(factConfirmed({ label: "a", value: "b", source: { kind: "stated", by: "Martin" } }), false)
})

test("one action decides with option + reason and writes decider + timestamp", () => {
  const now = at("2026-12-22")
  const r = decide(base, [], { optionId: "reject", reason: "  not yet  " }, "Luke@lessthanzerobarbers.com", now)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(r.event, { type: "decided", decisionId: "t1", optionId: "reject", reason: "not yet", by: LUKE, at: now.toISOString() })
  const v = viewDecision(base, [r.event], now)
  assert.equal(v.status, "decided")
  const again = decide(base, [r.event], { optionId: "approve" }, LUKE, now)
  assert.equal(again.ok, false)
})

test("reason is optional; unknown option refused", () => {
  const r = decide(base, [], { optionId: "approve" }, LUKE, at("2026-12-22"))
  assert.ok(r.ok && r.event.reason === null)
  assert.equal(decide(base, [], { optionId: "maybe" }, LUKE, at("2026-12-22")).ok, false)
})

test("non-owners (incl. Martin) cannot decide and are told who can", () => {
  const r = decide(base, [], { optionId: "approve" }, MARTIN, at("2026-12-22"))
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(r.error, /Luke/)
  assert.equal(decide(base, [], { optionId: "approve" }, COSMIN, at("2026-12-22")).ok, false)
})

test("overdue then escalated to Cosmin", () => {
  assert.equal(viewDecision(base, [], at("2026-12-24")).status, "pending")
  const od = viewDecision(base, [], at("2026-12-25"))
  assert.equal(od.status, "overdue")
  assert.equal(od.daysOverdue, 1)
  assert.equal(od.escalatedTo, null)
  const es = viewDecision(base, [], at(`2026-12-${24 + ESCALATE_AFTER_DAYS}`))
  assert.equal(es.status, "escalated")
  assert.equal(es.escalatedTo, CADENCE_OWNER)
  assert.equal(CADENCE_OWNER, COSMIN)
  assert.deepEqual(notificationPlan(es)!.recipients, [LUKE, COSMIN])
  assert.deepEqual(stalled([es]).map((v) => v.id), ["t1"])
})

test("Martin is never a notification recipient", () => {
  const asMartin: Decision = { ...base, ownerEmails: [MARTIN, LUKE] }
  for (const day of ["2026-12-21", "2026-12-25", "2026-12-31"]) {
    for (const d of [asMartin, ...SEED_DECISIONS]) {
      const p = notificationPlan(viewDecision(d, [], at(day)))
      if (!p) continue
      assert.ok(!p.recipients.includes(CEO), `${d.id} ${day}`)
    }
  }
})

test("cadence queue: escalated/overdue first, then oldest decide-by, grouped by area", () => {
  const ds: Decision[] = [
    { ...base, id: "late", decideBy: "2026-12-30", area: "HR" },
    { ...base, id: "early", decideBy: "2026-12-22", area: "HR" },
    { ...base, id: "none", decideBy: null, area: "HR" },
    { ...base, id: "esc", decideBy: "2026-12-10", area: "Training" },
  ]
  const g = cadenceQueue(viewAll(ds, [], at("2026-12-21")))
  assert.equal(g[0].area, "Training")
  assert.deepEqual(g[0].items.map((v) => v.status), ["escalated"])
  assert.deepEqual(g[1].items.map((v) => v.id), ["early", "late", "none"])
})

test("decided items leave the queue", () => {
  const r = decide(base, [], { optionId: "approve" }, LUKE, at("2026-12-21"))
  assert.ok(r.ok)
  if (r.ok) assert.equal(cadenceQueue(viewAll([base], [r.event], at("2026-12-21"))).length, 0)
})

test("board summary counts made / pending / overdue per leader", () => {
  const ds: Decision[] = [
    { ...base, id: "a", ownerEmails: [LUKE, COSMIN], decideBy: "2026-12-30" },
    { ...base, id: "b", ownerEmails: [LUKE], decideBy: "2026-12-10" },
    { ...base, id: "c", ownerEmails: [RAVI], decideBy: "2026-12-30" },
  ]
  const ev = decide(ds[2], [], { optionId: "approve" }, RAVI, at("2026-12-21"))
  assert.ok(ev.ok)
  const events: DecisionEvent[] = ev.ok ? [ev.event] : []
  const s = Object.fromEntries(boardSummary(viewAll(ds, events, at("2026-12-21"))).map((x) => [x.email, x]))
  assert.deepEqual([s[LUKE].made, s[LUKE].pending, s[LUKE].overdue, s[LUKE].escalated], [0, 1, 1, 1])
  assert.deepEqual([s[COSMIN].made, s[COSMIN].pending, s[COSMIN].overdue], [0, 1, 0])
  assert.deepEqual([s[RAVI].made, s[RAVI].pending], [1, 0])
  assert.equal(s[MARIO].made + s[MARIO].pending + s[MARIO].overdue, 0)
  assert.equal(s[MARTIN], undefined)
})

test("seeded decisions present with stated owners and seed label", () => {
  const want: Record<string, string[]> = {
    "pipeline-approval": [LUKE, COSMIN],
    "jake-payslip-questions": [COSMIN, LUKE],
    "taxassist-we-26-dec": [COSMIN, LUKE],
    "coo-narrative-weekly": [COSMIN],
    "cpd-reviews-overdue": [RAVI, LUKE, MARIO],
    "hire-call-soresby": [COSMIN, LUKE],
  }
  assert.deepEqual(SEED_DECISIONS.map((d) => d.id).sort(), Object.keys(want).sort())
  for (const [id, owners] of Object.entries(want)) {
    assert.deepEqual(seed(id).ownerEmails, owners, id)
    assert.equal(seed(id).seedLabel, LIVE_SEED_LABEL)
    assert.equal(seed(id).decideBy, "2026-12-24", id)
  }
  assert.ok(!/preview/i.test(LIVE_SEED_LABEL))
  assert.equal(DEFAULT_DECIDE_BY, "2026-12-24")
  for (const d of SEED_DECISIONS) assert.ok(!d.ownerEmails.includes(MARTIN))
})

test("pipeline: approve/amend/reject, decide-by 24 Dec default, Martin can change it", () => {
  const d = seed("pipeline-approval")
  assert.deepEqual(d.options.map((o) => o.id), ["approve", "amend", "reject"])
  assert.equal(d.decideBy, "2026-12-24")
  const r = setDecideBy(d, [], "2027-01-05", MARTIN, at("2026-12-21"))
  assert.ok(r.ok)
  if (r.ok) assert.equal(viewDecision(d, [r.event], at("2026-12-21")).decideBy, "2027-01-05")
  assert.equal(setDecideBy(d, [], "2027-01-05", LUKE, at("2026-12-21")).ok, false)
  assert.equal(setDecideBy(d, [], "nope", MARTIN, at("2026-12-21")).ok, false)
})

test("Jake: cannot complete while any of the 5 questions is open; totals are alternatives", () => {
  const d = seed("jake-payslip-questions")
  assert.equal(d.subItems!.length, 5)
  const qs = d.subItems!.map((s) => s.question).join(" | ")
  for (const s of ["start date", "14 Nov", "£104", "£160", "28 Nov", "deductions", "12 Dec", "arrears"]) assert.ok(qs.includes(s), s)
  assert.deepEqual(d.subItems!.find((s) => s.id === "total")!.alternatives, ["£944", "£976", "£1,000.91"])
  assert.deepEqual(JAKE_TOTAL_ALTERNATIVES, ["£944", "£976", "£1,000.91"])
  const now = at("2026-12-21")
  assert.equal(decide(d, [], { optionId: "agree" }, COSMIN, now).ok, false)
  assert.equal(resolveSubItem(d, [], { subItemId: "total", resolution: "£500" }, COSMIN, now).ok, false)
  const events: DecisionEvent[] = []
  const answers: Record<string, string> = { "start-date": "Other date TBC", "we-14-nov": "£160", "we-28-nov": "None", "we-12-dec": "Other: see note", total: "£976" }
  for (const s of d.subItems!) {
    if (s.id === "total") assert.equal(decide(d, events, { optionId: "agree" }, LUKE, now).ok, false)
    const r = resolveSubItem(d, events, { subItemId: s.id, resolution: answers[s.id] }, LUKE, now)
    assert.ok(r.ok, s.id)
    if (r.ok) events.push(r.event)
  }
  assert.ok(decide(d, events, { optionId: "agree" }, LUKE, now).ok)
})

test("TaxAssist w/e 26 Dec exceptions are sub-questions", () => {
  const ids = seed("taxassist-we-26-dec").subItems!.map((s) => s.id)
  assert.deepEqual(ids, ["logan-status", "martin-status", "jake-xmas"])
})

test("COO narrative is recurring; CPD overdue names are marked missing from the fact pack", () => {
  assert.equal(seed("coo-narrative-weekly").kind, "recurring")
  const cpd = seed("cpd-reviews-overdue")
  const list = cpd.facts.find((f) => f.label.startsWith("Overdue list"))!
  assert.equal(list.value, null)
  assert.equal(list.source.kind, "missing")
  assert.match(list.source.kind === "missing" ? list.source.note : "", /not in the fact pack/)
  const live = cpd.facts.find((f) => f.label === "Live chase 21 Dec 2026")!
  assert.match(String(live.value), /11 findings/)
})

test("hire call is shop-wide only: Soresby 90.6% triggers, Woodseats 61.3% does not; per-barber never triggers", () => {
  assert.deepEqual(
    BOOKSY_SNAPSHOT_21_DEC.sites.map((s) => [s.site, s.pct]),
    [["Soresby", 90.6], ["Woodseats", 61.3]],
  )
  assert.ok(!BOOKSY_SNAPSHOT_21_DEC.sites.some((s) => /Chesterfield/.test(s.site)))
  assert.equal(HIRE_THRESHOLD_PCT, 80)
  assert.equal(HIRE_WATCH_PCT, 75)
  assert.equal(hireTriggered(BOOKSY_SNAPSHOT_21_DEC.sites), true)
  assert.equal(hireTriggered(BOOKSY_SNAPSHOT_21_DEC.sites.filter((s) => s.site === "Woodseats")), false)
  assert.equal(hireTriggered([{ site: "Soresby", pct: 80 }]), true)
  assert.equal(hireTriggered([{ site: "Soresby", pct: 79.9 }]), false)
  const soresby = HIRE_DECISION_FACTS.find((f) => f.label === "Soresby shop-wide utilisation")!
  assert.match(String(soresby.value), /103h25m booked \+ 36h05m Time Reservations = 139h30m\) of 153h55m/)

  // Per-barber figures are over 80% but must never cause a hire call on their own.
  assert.deepEqual(BOOKSY_SNAPSHOT_21_DEC.barbersOver80.map((b) => b.pct), [250.0, 108.3, 101.2, 98.5, 97.0, 90.5, 89.2])
  assert.ok(BOOKSY_SNAPSHOT_21_DEC.barbersOver80.every((b) => b.pct >= HIRE_THRESHOLD_PCT))
  assert.equal(hireTriggered(BOOKSY_SNAPSHOT_21_DEC.sites.filter((s) => s.site === "Woodseats")), false)
  // @ts-expect-error per-barber rows have no `site`, so they cannot be passed as a trigger.
  hireTriggered(BOOKSY_SNAPSHOT_21_DEC.barbersOver80)

  const trigger = HIRE_DECISION_FACTS.find((f) => f.label === "Hire-call trigger")!
  assert.match(String(trigger.value), /Shop-wide \(site\) utilisation only/)
  assert.match(String(trigger.value), /80% site/)
  assert.match(String(trigger.value), /75% site/)
  const barberFact = HIRE_DECISION_FACTS.find((f) => f.label.startsWith("Per-barber"))!
  assert.match(barberFact.label, /never a hire trigger/)

  const hire = CONVERSIONS.find((c) => c.from.startsWith("Hire call"))!
  assert.deepEqual(hire.owners, [COSMIN, LUKE])
  assert.equal(hire.triggeredNow, true)
  assert.match(hire.trigger, /shop-wide/)
  assert.match(hire.note, /Hire call: Soresby 90\.6%/)
  assert.match(hire.note, /Woodseats 61\.3% is below the 75% watch/)
  for (const from of ["TaxAssist", "Holiday", "Pipeline"]) assert.ok(CONVERSIONS.some((c) => c.from.startsWith(from)), from)
})

test("go-live: pipeline decided by Luke+Cosmin; hire call open with Soresby 90.6% / Woodseats 61.3%", () => {
  const now = at("2026-12-21")
  const views = viewAll(SEED_DECISIONS, [PIPELINE_DECIDED_EVENT], now)
  const p = views.find((v) => v.id === "pipeline-approval")!
  assert.equal(p.status, "decided")
  assert.ok([LUKE, COSMIN].includes(PIPELINE_DECIDED_EVENT.by))
  const h = views.find((v) => v.id === "hire-call-soresby")!
  assert.equal(h.status, "pending")
  const text = HIRE_CALL_DECISION.facts.map((f) => `${f.label} ${f.value}`).join(" | ")
  for (const s of ["90.6", "61.3", "37h45", "91.7", "84.1", "65.5"]) assert.ok(text.includes(s), s)
  assert.equal(views.filter((v) => v.status !== "decided").length, 5)
})

test("notices: request once, daily overdue, escalation adds Cosmin, never Martin, idempotent", () => {
  const views = viewAll(SEED_DECISIONS, [PIPELINE_DECIDED_EVENT], at("2026-12-21"))
  const first = planNotices(views, at("2026-12-21"), new Set())
  assert.ok(first.length > 0)
  assert.ok(first.every((n) => n.recipient !== MARTIN && n.stage === "request"))
  assert.ok(!first.some((n) => n.decisionId === "pipeline-approval"))
  assert.deepEqual(planNotices(views, at("2026-12-21"), new Set(first.map((n) => n.key))), [])
  const recipients = [...groupNoticesByRecipient(first).keys()].sort()
  assert.deepEqual(recipients, [COSMIN, LUKE, MARIO, RAVI].sort())
  const late = viewAll(SEED_DECISIONS, [PIPELINE_DECIDED_EVENT], at("2026-12-29"))
  const esc = planNotices(late, at("2026-12-29"), new Set(first.map((n) => n.key)))
  assert.ok(esc.length > 0 && esc.every((n) => n.stage === "escalation" && n.recipient !== MARTIN))
  assert.equal(NOTIFY_KIND.escalation, "decision-escalation")
})
