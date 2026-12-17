"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import { AREA_OWNERS } from "@/lib/feeds/registry-shared"
import {
  CHAIR,
  OUTCOME_LABEL,
  canChair,
  captureMinutes,
  confirmOutcome,
  generateAgenda,
  meetingDateFor,
  recordAttendance,
  rejectOutcome,
  snapshotAgenda,
  type MinutesSource,
  type Person,
  type RaidMeeting,
} from "@/lib/raid/meeting-shared"
import { insertMeetingWithAgenda, loadMeetings, resolveOutcomeRow, saveAttendance, saveMinutes } from "@/lib/raid/meeting-store"
import { meetingWriteBlock } from "@/lib/raid/schema"
import { insertItem, loadRaid, persistDelta } from "@/lib/raid/store"

export type ProposalPreview = { id: string; kind: string; ref: string | null; raw: string; verdict: string; ok: boolean }
export type MeetingActionState = { ok: boolean; message?: string; error?: string; errors?: string[]; proposals?: ProposalPreview[] }

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const notSaved = (block: string, extra: Partial<MeetingActionState> = {}): MeetingActionState => ({ ok: false, error: `All checks passed, but nothing was saved. ${block}`, ...extra })
const PEOPLE: Person[] = Object.values(AREA_OWNERS).map((o) => ({ name: o.name, email: o.email }))
const people = (fd: FormData, k: string) => {
  const picked = new Set(fd.getAll(k).map((v) => String(v).toLowerCase()))
  return PEOPLE.filter((p) => picked.has(p.email))
}

async function context() {
  const user = await requireUser()
  const raid = await loadRaid()
  const meet = await loadMeetings(raid.items)
  return { user, raid, meet }
}

export async function freezeAgenda(_p: MeetingActionState, fd: FormData): Promise<MeetingActionState> {
  const { user, raid, meet } = await context()
  if (!canChair(user)) return { ok: false, error: "Only the chair (Cosmin) or Martin can freeze the agenda." }
  const week = s(fd, "weekOf")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || new Date(`${week}T00:00:00Z`).getUTCDay() !== 1) return { ok: false, error: "Pick the Monday of the meeting week." }
  if (meet.meetings.some((m) => m.weekOf === week && m.agenda)) return { ok: false, error: "This week's agenda is already frozen. Snapshots can't be regenerated." }
  const last = meet.meetings.filter((m) => m.heldAt && m.weekOf < week).sort((a, b) => (a.weekOf < b.weekOf ? 1 : -1))[0]
  const agenda = snapshotAgenda(
    generateAgenda(raid.items, { nowMs: Date.now(), weekOf: week, lastHeldAt: last?.heldAt ?? null, source: raid.source, dismissedPairs: last?.dismissedDuplicates }),
  )
  const block = await meetingWriteBlock()
  if (block) return notSaved(block)
  const meeting: RaidMeeting = {
    id: 0, weekOf: week, meetingDate: meetingDateFor(week), heldAt: null, chair: CHAIR, attendees: [], apologies: [],
    agenda, agendaFrozenBy: user.name, minutes: [], outcomes: [], dismissedDuplicates: [],
  }
  const id = await insertMeetingWithAgenda(meeting, user.name)
  revalidatePath("/raid/meetings", "layout")
  return { ok: true, message: `Agenda frozen for w/c ${week} (meeting #${id}, checksum ${agenda.checksum}).` }
}

async function chairMeeting(fd: FormData) {
  const ctx = await context()
  const meeting = ctx.meet.meetings.find((m) => m.id === Number(fd.get("meetingId")))
  if (!canChair(ctx.user)) return { ...ctx, meeting: null, error: "Only the chair (Cosmin) or Martin can do this." }
  if (!meeting) return { ...ctx, meeting: null, error: "Meeting not found." }
  return { ...ctx, meeting, error: null }
}

export async function recordMeetingHeld(_p: MeetingActionState, fd: FormData): Promise<MeetingActionState> {
  const { user, meeting, error } = await chairMeeting(fd)
  if (!meeting) return { ok: false, error: error! }
  const res = recordAttendance(meeting, { heldOn: s(fd, "heldOn"), attendees: people(fd, "attendees"), apologies: people(fd, "apologies") }, Date.now())
  if (!res.ok) return { ok: false, error: res.error }
  const block = await meetingWriteBlock()
  if (block) return notSaved(block)
  await saveAttendance(res.value, user.name)
  revalidatePath("/raid/meetings", "layout")
  return { ok: true, message: "Meeting recorded as held." }
}

export async function captureMeetingMinutes(_p: MeetingActionState, fd: FormData): Promise<MeetingActionState> {
  const { user, raid, meeting, error } = await chairMeeting(fd)
  if (!meeting) return { ok: false, error: error! }
  const now = Date.now()
  const source = (s(fd, "source") || "muse-paste") as MinutesSource
  const res = captureMinutes(meeting, { text: String(fd.get("text") ?? ""), source, fileName: s(fd, "fileName") || null, capturedBy: user.name }, now)
  if (!res.ok) return { ok: false, error: res.error }
  // Show what each outcome would do once confirmed. Nothing is applied here.
  const proposals: ProposalPreview[] = res.value.proposals.map((o) => {
    if (o.status === "duplicate") return { id: o.id, kind: OUTCOME_LABEL[o.kind], ref: o.ref, raw: o.raw, ok: false, verdict: o.note ?? "Duplicate" }
    const trial = confirmOutcome(res.value.meeting, o.id, raid.items, user.name, now)
    return {
      id: o.id,
      kind: OUTCOME_LABEL[o.kind],
      ref: o.ref,
      raw: o.raw,
      ok: trial.ok && trial.value.outcome.status === "confirmed",
      verdict: trial.ok ? (trial.value.outcome.status === "duplicate" ? `Duplicate: ${trial.value.outcome.note}` : "Ready to confirm into the log") : `Needs fixing: ${trial.error}`,
    }
  })
  const summary = { proposals, message: `${proposals.length} outcome(s) found. None applied to the RAID log.` }
  const block = await meetingWriteBlock()
  if (block) return notSaved(block, summary)
  await saveMinutes(meeting.id, res.value.capture, res.value.proposals, user.name)
  revalidatePath("/raid/meetings", "layout")
  return { ok: true, ...summary, message: `Minutes saved as captured. ${summary.message}` }
}

export async function confirmMeetingOutcome(_p: MeetingActionState, fd: FormData): Promise<MeetingActionState> {
  const { user, raid, meeting, error } = await chairMeeting(fd)
  if (!meeting) return { ok: false, error: error! }
  const res = confirmOutcome(meeting, s(fd, "outcomeId"), raid.items, user.name, Date.now(), { createAnyway: s(fd, "createAnyway") === "yes" })
  if (!res.ok) return { ok: false, error: res.error, errors: res.errors }
  const { outcome, before, after, draft } = res.value
  const block = await meetingWriteBlock()
  if (block) return notSaved(block, { message: outcome.status === "duplicate" ? `Would be marked duplicate: ${outcome.note}` : "Would be confirmed into the log." })
  if (before && after) await persistDelta(before, after)
  let resultRef = outcome.resultRef
  if (draft) resultRef = `#${await insertItem(draft, user.name)}`
  await resolveOutcomeRow(meeting.id, { ...outcome, resultRef })
  revalidatePath("/raid", "layout")
  return { ok: true, message: outcome.status === "duplicate" ? `Marked duplicate: ${outcome.note}` : `Confirmed into the log${resultRef ? ` (${resultRef})` : ""}.` }
}

export async function rejectMeetingOutcome(_p: MeetingActionState, fd: FormData): Promise<MeetingActionState> {
  const { user, meeting, error } = await chairMeeting(fd)
  if (!meeting) return { ok: false, error: error! }
  const res = rejectOutcome(meeting, s(fd, "outcomeId"), user.name, s(fd, "reason"), Date.now())
  if (!res.ok) return { ok: false, error: res.error }
  const block = await meetingWriteBlock()
  if (block) return notSaved(block)
  await resolveOutcomeRow(meeting.id, res.value)
  revalidatePath("/raid/meetings", "layout")
  return { ok: true, message: "Rejected. The RAID log is unchanged." }
}
