// SYNTHETIC RAID loop for the preview only, built from the synthetic RAID items and meetings
// with the real rules, so each week shows a different stage of the loop.

import { dayMs, type RaidItem } from "./raid-shared"
import { meetingDateFor, weekOf, type RaidMeeting } from "./meeting-shared"
import { emptyLoop, generatePack, parseSubmission, approveProposal, rejectProposal, submitMinutes, type LoopState, type PackOrigin } from "./loop-shared"

const SOURCE = "Synthetic RAID log (preview)"
const COSMIN = { id: "synthetic-cosmin", name: "Cosmin", email: "cosmin@lessthanzerobarbers.com", isCompany: true, isOwner: true, isHrLead: false, canViewDashboard: true }

export function syntheticLoop(items: RaidItem[], meetings: RaidMeeting[], nowMs: number): LoopState {
  let s = emptyLoop()
  const wk = (n: number) => weekOf(nowMs + n * 7 * dayMs)
  const pack = (week: string, at: string, origin: PackOrigin) => {
    const r = generatePack(items, s.packs, { nowMs: Date.parse(at), weekOf: week, lastHeldAt: null, source: SOURCE, origin, actor: origin === "martin-muse" ? "Martin's Muse" : "RAID app", onBehalfOf: "Martin" })
    if (r.ok) s = { ...s, packs: [...s.packs, { ...r.value.pack, synthetic: true }], audit: [...s.audit, r.value.audit] }
  }
  const submit = (week: string, source: "cosmin-muse" | "mario-muse", at: string, payload: Record<string, unknown>) => {
    const who = source === "cosmin-muse" ? "Cosmin" : "Mario"
    const p = parseSubmission({ packId: `PACK-${week}-v1`, onBehalfOf: who, ...payload }, s.packs, who)
    if (!p.ok) return
    const r = submitMinutes(s, p.value, { channel: "intake", source, submittedVia: `${who}'s Muse`, actor: `${who}'s Muse`, nowMs: Date.parse(at) })
    if (r.ok) s = r.value.state
  }

  // Week -4: app pack on time; Mario's Muse submits; Cosmin approves.
  pack(wk(-4), `${wk(-4)}T07:00:00Z`, "app")
  submit(wk(-4), "mario-muse", `${meetingDateFor(wk(-4))}T12:00:00Z`, {
    submissionId: "mario-w4",
    minutes: "[Synthetic] RAID weekly. Booksy reviews discussed.",
    updates: [{ ref: "A-002", kind: "update", note: "[Synthetic] Asking regulars for reviews at checkout" }],
  })
  // Week -3: pack generated late (Tuesday).
  pack(wk(-3), `${meetingDateFor(wk(-3))}T08:45:00Z`, "app")
  // Week -2: no pack at all (missed).
  // Week -1: Martin's Muse pack on time; Cosmin's Muse minutes; one approved, one rejected, rest pending.
  pack(wk(-1), `${wk(-1)}T06:30:00Z`, "martin-muse")
  submit(wk(-1), "cosmin-muse", `${meetingDateFor(wk(-1))}T11:00:00Z`, {
    submissionId: "cosmin-w1",
    minutes: "[Synthetic] RAID weekly, chaired by Cosmin. Captured with Muse.\nWoodseats terminal: provider can't repair inside a week.",
    decisions: [{ ref: "I-003", decision: "Replace the Woodseats terminal", decisionMaker: "Martin", date: meetingDateFor(wk(-1)), rationale: "Provider can't repair within 7 days", options: ["Replace", "Switch provider", "Wait"] }],
    actions: [
      { ref: "R-001", owner: "Luke", due: meetingDateFor(wk(0)), text: "Confirm New Year cover with each site manager" },
      { ref: "D-004", owner: "Ravi", due: meetingDateFor(wk(0)), text: "Book a backup assessor for January" },
    ],
    updates: [{ ref: "A-002", kind: "retest", result: "fail", evidence: "Review count still flat in week 50" }],
    newItems: [{ type: "R", area: "training", owner: "Ravi", title: "Assessor sickness delays January sign-offs" }],
  })
  // Mario's Muse sends the same R-001 action again: deduped to the original.
  submit(wk(-1), "mario-muse", `${meetingDateFor(wk(-1))}T13:00:00Z`, {
    submissionId: "mario-w1",
    minutes: "[Synthetic] Mario's notes from the RAID weekly.",
    actions: [{ ref: "R-001", owner: "Luke", due: meetingDateFor(wk(0)), text: "Confirm New Year cover with each site manager" }],
  })

  const meetingFor = (week: string) => meetings.find((m) => m.weekOf === week) ?? null
  const decideAt = Date.parse(`${meetingDateFor(wk(-1))}T15:00:00Z`)
  const approve = (match: (p: LoopState["proposals"][number]) => boolean, week: string, at: number) => {
    const p = s.proposals.find((x) => x.status === "pending" && x.weekOf === week && match(x))
    if (!p) return
    const r = approveProposal(s, p.id, { meeting: meetingFor(week), items, approver: COSMIN, nowMs: at })
    if (r.ok) s = r.value.state
  }
  approve((p) => p.kind === "update", wk(-4), Date.parse(`${meetingDateFor(wk(-4))}T16:00:00Z`))
  approve((p) => p.kind === "action" && p.ref === "R-001", wk(-1), decideAt)
  const toReject = s.proposals.find((p) => p.weekOf === wk(-1) && p.ref === "D-004")
  if (toReject) {
    const r = rejectProposal(s, toReject.id, "Cosmin", "[Synthetic] Ravi already has a backup booked", decideAt)
    if (r.ok) s = r.value.state
  }
  // This week: Martin's Muse pack on Monday, so it reflects last week's approved action.
  pack(wk(0), `${wk(0)}T06:30:00Z`, "martin-muse")
  return s
}
