// SYNTHETIC weekly RAID meetings for the preview only. Built from the synthetic RAID
// items with the real rules, so each week shows a different cadence outcome.

import { AREA_OWNERS } from "../feeds/registry-shared"
import { dayMs, isoDay, type RaidItem } from "./raid-shared"
import {
  CHAIR,
  captureMinutes,
  confirmOutcome,
  generateAgenda,
  meetingDateFor,
  rejectOutcome,
  snapshotAgenda,
  weekOf,
  type Person,
  type RaidMeeting,
} from "./meeting-shared"

const p = (k: keyof typeof AREA_OWNERS): Person => ({ name: AREA_OWNERS[k].name, email: AREA_OWNERS[k].email })
const SOURCE = "Synthetic RAID log (preview)"

function held(id: number, week: string, items: RaidItem[], heldOn: string, lastHeldAt: string | null, apologies: Person[] = []): RaidMeeting {
  const agendaAt = Date.parse(`${heldOn}T08:30:00Z`)
  return {
    id,
    weekOf: week,
    meetingDate: meetingDateFor(week),
    heldAt: `${heldOn}T09:00:00.000Z`,
    chair: CHAIR,
    attendees: [CHAIR, p("people"), p("customer"), p("training"), p("strategy")].filter((x) => !apologies.some((a) => a.email === x.email)),
    apologies,
    agenda: snapshotAgenda(generateAgenda(items, { nowMs: agendaAt, weekOf: week, lastHeldAt, source: SOURCE })),
    agendaFrozenBy: CHAIR.name,
    minutes: [],
    outcomes: [],
    dismissedDuplicates: [],
    synthetic: true,
  }
}

export function syntheticMeetings(items: RaidItem[], nowMs: number): RaidMeeting[] {
  const thisWeek = weekOf(nowMs)
  const wk = (n: number) => isoDay(Date.parse(`${thisWeek}T00:00:00Z`) + n * 7 * dayMs)
  const tue = (n: number) => meetingDateFor(wk(n))

  // Week -4: held on time, minutes captured, outcomes confirmed/rejected.
  let m4 = held(101, wk(-4), items, tue(-4), null)
  const cap4 = captureMinutes(
    m4,
    {
      text: [
        "[Synthetic] RAID weekly, chaired by Cosmin. Captured with Muse.",
        "Discussed the Cavendish lease and Booksy reviews.",
        `ACTION: R-006 | Martin | ${tue(-2)} | Chase agent for heads of terms`,
        `ACTION: A-002 | Mario | ${tue(-3)} | Ask regulars for Booksy reviews at checkout`,
      ].join("\n"),
      source: "muse-paste",
      fileName: null,
      capturedBy: CHAIR.name,
    },
    Date.parse(`${tue(-4)}T11:00:00Z`),
  )
  if (cap4.ok) {
    m4 = cap4.value.meeting
    const at = Date.parse(`${tue(-4)}T11:05:00Z`)
    const c1 = confirmOutcome(m4, m4.outcomes[0].id, items, CHAIR.name, at)
    const r2 = rejectOutcome(m4, m4.outcomes[1].id, CHAIR.name, "Mario already doing this as part of the customer loop", at)
    m4 = { ...m4, outcomes: [c1.ok ? c1.value.outcome : m4.outcomes[0], r2.ok ? r2.value : m4.outcomes[1]] }
  }

  // Week -3: held two days late and no minutes ever captured.
  const m3 = held(102, wk(-3), items, isoDay(Date.parse(`${tue(-3)}T00:00:00Z`) + 2 * dayMs), m4.heldAt)

  // Week -2: no record at all (missed).

  // Week -1: held on time, Muse minutes captured, outcomes awaiting the chair.
  let m1 = held(103, wk(-1), items, tue(-1), m3.heldAt, [p("strategy")])
  const cap1 = captureMinutes(
    m1,
    {
      text: [
        "[Synthetic] RAID weekly, chaired by Cosmin. Captured with Muse.",
        "Present: Cosmin, Luke, Mario, Ravi. Apologies: Martin.",
        "Woodseats terminal: provider can't repair inside a week.",
        `- DECISION: I-003 | Cosmin | ${tue(-1)} | Replace the Woodseats terminal | Provider can't repair within 7 days | Replace; Switch provider; Wait`,
        `- ACTION: R-001 | Luke | ${tue(0)} | Confirm New Year cover with each site manager`,
        `- ACTION: R-001 | Luke | ${tue(0)} | Confirm cover with site managers`,
        "- NEW: R | training | Ravi | Assessor sickness delays January sign-offs",
        "- RETEST: A-002 | fail | Review count still flat in week 50",
        "- CLOSE: R-006 | Heads of terms received | Low: rent up 4% | pass",
        "Next meeting same time next week.",
      ].join("\n"),
      source: "muse-import",
      fileName: "raid-weekly-muse.txt",
      capturedBy: CHAIR.name,
    },
    Date.parse(`${tue(-1)}T10:30:00Z`),
  )
  if (cap1.ok) m1 = cap1.value.meeting

  return [m1, m3, m4]
}
