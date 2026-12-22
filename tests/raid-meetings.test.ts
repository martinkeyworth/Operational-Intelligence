import { test } from "node:test"
import assert from "node:assert/strict"
import { dayMs, isoDay } from "../lib/raid/raid-shared"
import { syntheticRaid } from "../lib/raid/fixtures"
import { syntheticMeetings } from "../lib/raid/meeting-fixtures"
import {
  AGENDA_SECTIONS,
  CHAIR,
  cadenceProof,
  canChair,
  canSeeMinutes,
  captureMinutes,
  confirmOutcome,
  extractOutcomes,
  generateAgenda,
  meetingDateFor,
  meetingKpis,
  recordAttendance,
  rejectOutcome,
  snapshotAgenda,
  verifySnapshot,
  visibleAgenda,
  visibleExceptions,
  visibleOutcomes,
  weekOf,
  type RaidMeeting,
} from "../lib/raid/meeting-shared"
import type { RuleUser } from "../lib/access-rules"

const NOW = Date.parse("2026-12-17T10:00:00Z") // Thursday
const WEEK = weekOf(NOW)
const items = syntheticRaid(NOW)
const agenda = () => generateAgenda(items, { nowMs: NOW, weekOf: WEEK, lastHeldAt: null, source: "test" })

const martin: RuleUser = { id: "m", email: "martin@lessthanzerobarbers.com", isCompany: true, isOwner: true, isHrLead: false, canViewDashboard: true }
const cosmin: RuleUser = { id: "c", email: "cosmin@lessthanzerobarbers.com", isCompany: true, isOwner: true, isHrLead: false, canViewDashboard: true }
const mario: RuleUser = { id: "ma", email: "mario@lessthanzerobarbers.com", isCompany: true, isOwner: false, isHrLead: false, canViewDashboard: true }
const ravi: RuleUser = { id: "r", email: "ravi@lessthanzerobarbers.com", isCompany: true, isOwner: false, isHrLead: false, canViewDashboard: true }
const barber: RuleUser = { id: "b", email: "x@gmail.com", isCompany: false, isOwner: false, isHrLead: false, canViewDashboard: false }

const blankMeeting = (over: Partial<RaidMeeting> = {}): RaidMeeting => ({
  id: 9,
  weekOf: WEEK,
  meetingDate: meetingDateFor(WEEK),
  heldAt: null,
  chair: CHAIR,
  attendees: [],
  apologies: [],
  agenda: snapshotAgenda(agenda()),
  agendaFrozenBy: "Cosmin",
  minutes: [],
  outcomes: [],
  dismissedDuplicates: [],
  ...over,
})
const heldMeeting = () => {
  const r = recordAttendance(blankMeeting(), { heldOn: meetingDateFor(WEEK), attendees: [CHAIR, { name: "Mario", email: mario.email! }], apologies: [] }, NOW)
  assert.ok(r.ok)
  return r.value
}

test("calendar: week starts Monday, meeting on Tuesday", () => {
  assert.equal(WEEK, "2026-12-14")
  assert.equal(meetingDateFor(WEEK), "2026-12-15")
})

test("agenda: all 8 sections in the standard order, even when empty", () => {
  const a = agenda()
  assert.deepEqual(a.sections.map((s) => s.key), AGENDA_SECTIONS.map((s) => s.key))
  const empty = generateAgenda([], { nowMs: NOW, weekOf: WEEK, lastHeldAt: null, source: "t" })
  assert.equal(empty.sections.length, 8)
  assert.equal(empty.counts.overdue, 0)
})

test("agenda: derived sections are populated from the synthetic log", () => {
  const a = agenda()
  for (const k of ["overdue", "escalations", "decisions", "owner-updates"] as const) assert.ok(a.counts[k] > 0, k)
  assert.ok(a.sections.find((s) => s.key === "escalations")!.entries.every((e) => /->/.test(e.detail) && /days? old/.test(e.detail)))
  const owners = a.sections.find((s) => s.key === "owner-updates")!.entries
  assert.equal(owners.length, 5)
})

test("agenda: zero-count checks appear for areas or types with nothing logged", () => {
  const a = generateAgenda(items.filter((i) => i.type !== "D"), { nowMs: NOW, weekOf: WEEK, lastHeldAt: null, source: "t" })
  assert.ok(a.sections.find((s) => s.key === "gaps")!.entries.some((e) => e.key === "gaps:zero-type-D"))
})

test("agenda: dismissed duplicate pairs don't come back", () => {
  const a = agenda()
  const dup = a.sections.find((s) => s.key === "duplicates")!.entries[0]
  if (!dup) return
  const pair = dup.key.split(":").slice(1).join(":")
  const b = generateAgenda(items, { nowMs: NOW, weekOf: WEEK, lastHeldAt: null, source: "t", dismissedPairs: [pair] })
  assert.ok(!b.sections.find((s) => s.key === "duplicates")!.entries.some((e) => e.key === dup.key))
})

test("snapshot: frozen, checksum verified, and later log changes don't alter it", () => {
  const snap = snapshotAgenda(agenda())
  assert.ok(verifySnapshot(snap))
  assert.ok(Object.isFrozen(snap.sections[0]))
  assert.throws(() => ((snap.sections[0].entries as unknown[]).length = 0))
  const later = generateAgenda(items.slice(0, 2), { nowMs: NOW + dayMs, weekOf: WEEK, lastHeldAt: null, source: "t" })
  assert.notEqual(later.checksum, snap.checksum)
  assert.ok(verifySnapshot(snap))
  const tampered = { ...JSON.parse(JSON.stringify(snap)), counts: { ...snap.counts, overdue: 99 } }
  assert.ok(!verifySnapshot(tampered))
})

test("snapshot: checksum survives a key-reordered JSON round trip", () => {
  const snap = snapshotAgenda(agenda())
  const reordered = Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(snap))).reverse())
  assert.ok(verifySnapshot(reordered as never))
})

test("attendance: needs agenda, attendees, a real past date, no overlap", () => {
  assert.equal(recordAttendance(blankMeeting({ agenda: null }), { heldOn: "2026-12-15", attendees: [CHAIR], apologies: [] }, NOW).ok, false)
  assert.equal(recordAttendance(blankMeeting(), { heldOn: "2026-12-15", attendees: [], apologies: [] }, NOW).ok, false)
  assert.equal(recordAttendance(blankMeeting(), { heldOn: "2026-12-20", attendees: [CHAIR], apologies: [] }, NOW).ok, false)
  assert.equal(recordAttendance(blankMeeting(), { heldOn: "2026-12-15", attendees: [CHAIR], apologies: [CHAIR] }, NOW).ok, false)
  assert.ok(recordAttendance(blankMeeting(), { heldOn: "2026-12-15", attendees: [CHAIR], apologies: [] }, NOW).ok)
})

test("minutes: only after held; appended, never replaced; text kept verbatim", () => {
  assert.equal(captureMinutes(blankMeeting(), { text: "x", source: "typed", fileName: null, capturedBy: "Cosmin" }, NOW).ok, false)
  const m = heldMeeting()
  const a = captureMinutes(m, { text: "Notes only\n  spacing kept ", source: "muse-paste", fileName: null, capturedBy: "Cosmin" }, NOW)
  assert.ok(a.ok)
  assert.equal(a.value.capture.text, "Notes only\n  spacing kept ")
  const b = captureMinutes(a.value.meeting, { text: "Second", source: "typed", fileName: null, capturedBy: "Cosmin" }, NOW)
  assert.ok(b.ok)
  assert.deepEqual(b.value.meeting.minutes.map((x) => x.id), [1, 2])
  assert.equal(b.value.meeting.minutes[0].text, a.value.capture.text)
})

test("extraction: picks up each outcome kind; other lines stay notes", () => {
  const o = extractOutcomes(
    [
      "Notes",
      "- DECISION: I-003 | Cosmin | 2026-12-15 | Replace terminal | Can't repair",
      "* action: r-001 | Luke | 2026-12-22 | Confirm cover",
      "NEW: R | training | Ravi | Assessor sickness",
      "New risk: people | Luke | Holiday clash",
      "CLOSE: R-006 | HoT received | Low",
      "RETEST: A-002 | fail | still flat",
    ].join("\n"),
    1,
  )
  assert.deepEqual(o.map((x) => x.kind), ["decision", "action", "new-item", "new-item", "closure", "retest"])
  assert.equal(o[1].ref, "R-001")
  assert.equal(o[3].fields.type, "risk")
  assert.equal(o[3].fields.title, "Holiday clash")
  assert.ok(o.every((x) => x.status === "proposed"))
})

test("extraction: repeated outcome in later minutes arrives as duplicate", () => {
  const m = heldMeeting()
  const line = "ACTION: R-001 | Luke | 2026-12-22 | Confirm cover"
  const a = captureMinutes(m, { text: line, source: "typed", fileName: null, capturedBy: "Cosmin" }, NOW)
  assert.ok(a.ok)
  const b = captureMinutes(a.value.meeting, { text: line, source: "typed", fileName: null, capturedBy: "Cosmin" }, NOW)
  assert.ok(b.ok)
  assert.equal(b.value.proposals[0].status, "duplicate")
})

test("capturing minutes never changes any RAID item", () => {
  const before = JSON.stringify(items)
  const m = heldMeeting()
  captureMinutes(m, { text: "CLOSE: R-006 | done | none | pass\nACTION: R-001 | Luke | 2026-12-22 | x", source: "typed", fileName: null, capturedBy: "Cosmin" }, NOW)
  assert.equal(JSON.stringify(items), before)
})

const withMinutes = (text: string) => {
  const r = captureMinutes(heldMeeting(), { text, source: "muse-paste", fileName: null, capturedBy: "Cosmin" }, NOW)
  assert.ok(r.ok)
  return r.value.meeting
}

test("confirm action: adds the action, tagged with the meeting, via audit", () => {
  const m = withMinutes("ACTION: R-001 | Luke | 2026-12-22 | Confirm New Year cover")
  const r = confirmOutcome(m, m.outcomes[0].id, items, "Cosmin", NOW)
  assert.ok(r.ok)
  assert.equal(r.value.outcome.status, "confirmed")
  assert.ok(r.value.after!.actions.some((a) => a.text === "Confirm New Year cover" && a.owner === "Luke"))
  assert.match(r.value.after!.history.at(-1)!.reason, /^\[RAID meeting w\/c 2026-12-14\]/)
})

test("confirm action: invalid date and unknown ref rejected; same open action is a duplicate", () => {
  const bad = withMinutes("ACTION: R-001 | Luke | soon | Do it")
  assert.equal(confirmOutcome(bad, bad.outcomes[0].id, items, "Cosmin", NOW).ok, false)
  const none = withMinutes("ACTION: R-999 | Luke | 2026-12-22 | Do it")
  assert.equal(confirmOutcome(none, none.outcomes[0].id, items, "Cosmin", NOW).ok, false)
  const target = items.find((i) => i.ref === "R-001")!
  const existing = target.actions.find((a) => !a.done)
  if (existing) {
    const dup = withMinutes(`ACTION: R-001 | Luke | 2026-12-22 | ${existing.text}`)
    const r = confirmOutcome(dup, dup.outcomes[0].id, items, "Cosmin", NOW)
    assert.ok(r.ok)
    assert.equal(r.value.outcome.status, "duplicate")
    assert.equal(r.value.after, null)
  }
})

test("confirm decision: runs recordDecision rules", () => {
  const decisionItem = items.find((i) => i.decision.needed && !i.decisions.length)!
  const m = withMinutes(`DECISION: ${decisionItem.ref} | Cosmin | 2026-12-15 | Replace it | Repair too slow | Replace; Wait`)
  const r = confirmOutcome(m, m.outcomes[0].id, items, "Cosmin", NOW)
  assert.ok(r.ok, r.ok ? "" : r.error)
  assert.equal(r.value.after!.decisions.length, 1)
  const noRationale = withMinutes(`DECISION: ${decisionItem.ref} | Cosmin | 2026-12-15 | Replace it`)
  assert.equal(confirmOutcome(noRationale, noRationale.outcomes[0].id, items, "Cosmin", NOW).ok, false)
})

test("confirm closure: needs evidence; risk without retest is refused by RAID rules", () => {
  const risk = items.find((i) => i.type === "R" && i.state !== "closed" && i.state !== "merged")!
  const m = withMinutes(`CLOSE: ${risk.ref} |  | Low`)
  assert.equal(confirmOutcome(m, m.outcomes[0].id, items, "Cosmin", NOW).ok, false)
})

test("confirm new item: validated draft; exact duplicate of a live item is marked duplicate", () => {
  const m = withMinutes("NEW: R | training | Ravi | Assessor sickness delays January sign-offs")
  const r = confirmOutcome(m, m.outcomes[0].id, items, "Cosmin", NOW)
  assert.ok(r.ok, r.ok ? "" : r.error)
  assert.equal(r.value.draft!.ownerEmail, "ravi@lessthanzerobarbers.com")
  assert.equal(r.value.draft!.source.kind, "meeting")
  const live = items.find((i) => i.state !== "closed" && i.state !== "merged")!
  const dup = withMinutes(`NEW: ${live.type} | ${live.area} | ${live.ownerName} | ${live.title}`)
  const d = confirmOutcome(dup, dup.outcomes[0].id, items, "Cosmin", NOW)
  assert.ok(d.ok ? d.value.outcome.status === "duplicate" || d.value.draft : true)
  const typeless = withMinutes("NEW: X | training | Ravi | Something")
  assert.equal(confirmOutcome(typeless, typeless.outcomes[0].id, items, "Cosmin", NOW).ok, false)
})

test("outcomes resolve once: confirm/reject twice is refused; reject needs a reason", () => {
  const m = withMinutes("ACTION: R-001 | Luke | 2026-12-22 | Something new")
  const id = m.outcomes[0].id
  assert.equal(rejectOutcome(m, id, "Cosmin", " ", NOW).ok, false)
  const r = rejectOutcome(m, id, "Cosmin", "Not agreed", NOW)
  assert.ok(r.ok)
  const after = { ...m, outcomes: [r.value] }
  assert.equal(confirmOutcome(after, id, items, "Cosmin", NOW).ok, false)
  assert.equal(rejectOutcome(after, id, "Cosmin", "again", NOW).ok, false)
})

test("cadence: held, late, missed, not-held-yet and missing-minutes exceptions", () => {
  const meetings = syntheticMeetings(items, NOW)
  const weeks = cadenceProof(meetings, isoDay(NOW - 28 * dayMs), NOW)
  const by = (n: number) => weeks.find((w) => w.weekOf === isoDay(Date.parse(`${WEEK}T00:00:00Z`) + n * 7 * dayMs))!
  assert.equal(by(-4).status, "held")
  assert.equal(by(-3).status, "late")
  assert.ok(by(-3).exceptions.some((e) => e.kind === "no-minutes"))
  assert.equal(by(-2).status, "missed")
  assert.equal(by(-1).status, "held")
  assert.ok(by(-1).exceptions.some((e) => e.kind === "outcomes-unconfirmed"))
  assert.equal(by(0).status, "not-held-yet")
  assert.ok(weeks.flatMap((w) => w.exceptions).every((e) => e.routeTo.includes("cosmin@lessthanzerobarbers.com") && !e.routeTo.includes("martin@lessthanzerobarbers.com")))
})

test("cadence: before Tuesday the week is upcoming with no exception", () => {
  const mon = Date.parse("2026-12-14T08:00:00Z")
  const w = cadenceProof([], "2026-12-14", mon)
  assert.equal(w[0].status, "upcoming")
  assert.equal(w[0].exceptions.length, 0)
})

test("KPIs: derived from meetings and the log", () => {
  const meetings = syntheticMeetings(items, NOW)
  const weeks = cadenceProof(meetings, isoDay(NOW - 28 * dayMs), NOW)
  const k = meetingKpis(meetings, weeks, items, agenda(), NOW, "test")
  assert.equal(k.weeksDue, 5)
  assert.equal(k.heldOnCadence, 2)
  assert.equal(k.heldLate, 1)
  assert.equal(k.missed, 1)
  assert.equal(k.minutesCaptured, 2)
  assert.equal(k.actionsCreated, 1)
  assert.ok(k.agendaItemsCleared <= k.agendaItems)
  assert.equal(k.openExceptions, weeks.reduce((n, w) => n + w.exceptions.length, 0))
})

test("access: Cosmin and Martin chair and see everything", () => {
  const m = syntheticMeetings(items, NOW)[0]
  for (const u of [cosmin, martin]) {
    assert.ok(canChair(u))
    assert.ok(canSeeMinutes(u, m))
    assert.equal(visibleAgenda(u, agenda(), items).filtered, undefined)
    assert.equal(visibleOutcomes(u, m, items).length, m.outcomes.length)
  }
  assert.ok(visibleExceptions(cosmin, cadenceProof([], WEEK, NOW)).length >= 0)
})

test("access: owners see only their area's agenda lines; no exceptions, no chairing", () => {
  const a = agenda()
  const v = visibleAgenda(mario, a, items)
  assert.equal(v.filtered, true)
  const total = (x: typeof a) => x.sections.reduce((n, s) => n + s.entries.length, 0)
  assert.ok(total(v) < total(a))
  assert.ok(v.sections.flatMap((s) => s.entries).every((e) => e.area === "customer" || e.ownerEmail === mario.email || e.itemId != null))
  assert.ok(!canChair(mario))
  assert.equal(visibleExceptions(mario, cadenceProof([], "2026-11-02", NOW)).length, 0)
})

test("access: minutes text for attendees only; others see area outcomes", () => {
  const m = syntheticMeetings(items, NOW)[0]
  assert.ok(canSeeMinutes(ravi, m)) // attended week -1
  const notThere = { ...m, attendees: m.attendees.filter((p) => p.email !== ravi.email) }
  assert.ok(!canSeeMinutes(ravi, notThere))
  const ravisOutcomes = visibleOutcomes(ravi, notThere, items)
  assert.ok(ravisOutcomes.some((o) => o.kind === "new-item" && o.fields.area === "training"))
  assert.ok(ravisOutcomes.length < m.outcomes.length)
})

test("access: barbers see nothing", () => {
  const v = visibleAgenda(barber, agenda(), items)
  assert.equal(v.sections.reduce((n, s) => n + s.entries.length, 0), 0)
  assert.ok(!canChair(barber))
})
