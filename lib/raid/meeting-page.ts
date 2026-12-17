import "server-only"
import { dayMs, isoDay } from "./raid-shared"
import { cadenceProof, generateAgenda, meetingKpis, weekOf } from "./meeting-shared"
import { loadMeetings } from "./meeting-store"
import { loadRaid } from "./store"

/** Everything the meeting screens show, derived in one place from the log and meeting records. */
export async function loadMeetingContext(nowMs = Date.now()) {
  const raid = await loadRaid(nowMs)
  const meet = await loadMeetings(raid.items, nowMs)
  const thisWeek = weekOf(nowMs)
  const earliest = meet.meetings.map((m) => m.weekOf).sort()[0]
  const fromWeek = earliest ?? weekOf(Date.parse(`${isoDay(nowMs)}T00:00:00Z`) - 4 * 7 * dayMs)
  const weeks = cadenceProof(meet.meetings, fromWeek, nowMs)
  const lastHeld = meet.meetings.filter((m) => m.heldAt && m.weekOf < thisWeek).sort((a, b) => (a.weekOf < b.weekOf ? 1 : -1))[0]
  const liveAgenda = generateAgenda(raid.items, {
    nowMs,
    weekOf: thisWeek,
    lastHeldAt: lastHeld?.heldAt ?? null,
    source: raid.source,
    dismissedPairs: lastHeld?.dismissedDuplicates,
  })
  const kpis = meetingKpis(meet.meetings, weeks, raid.items, liveAgenda, nowMs, `${meet.source} + ${raid.source}`)
  const mode: "live" | "synthetic" = raid.mode === "live" && meet.mode === "live" ? "live" : "synthetic"
  return { raid, meet, thisWeek, weeks, liveAgenda, kpis, mode, thisWeeksMeeting: meet.meetings.find((m) => m.weekOf === thisWeek) ?? null }
}
