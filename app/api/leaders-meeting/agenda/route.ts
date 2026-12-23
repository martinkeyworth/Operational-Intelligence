import { NextResponse } from "next/server"
import { AGENDA_READERS, AGENDA_STATE_LABEL, agendaMarkdown, agendaState, fmtUk, nextMeetingDate, type AgendaReader } from "@/lib/leaders-meeting/meeting-shared"
import { authMuse } from "@/lib/leaders-meeting/intake-auth"
import { loadInstances } from "@/lib/leaders-meeting/store"

export const dynamic = "force-dynamic"

// Cosmin's Muse (distribution owner) or Martin's Muse reads the agenda here and
// places the document in Google Drive. The app itself never emails the agenda.
// Body: { source, instanceId? } — defaults to the next meeting.
export async function POST(req: Request) {
  const auth = await authMuse<AgendaReader>(req, AGENDA_READERS)
  if (!auth.ok) return auth.res
  const all = await loadInstances()
  const wanted = Number(auth.body.instanceId)
  const next = nextMeetingDate(Date.now())
  const i = Number.isInteger(wanted) && wanted > 0 ? all.find((x) => x.id === wanted) : all.find((x) => x.meetingDate === next)
  if (!i) return NextResponse.json({ ok: false, error: "Meeting not found." }, { status: 404 })
  const agenda = i.snapshot ?? i.agenda
  const state = agendaState(i)
  return NextResponse.json({
    ok: true,
    meeting: { id: i.id, date: i.meetingDate, startsUk: fmtUk(i.startsAt), status: i.status },
    agendaState: state,
    agendaStateLabel: AGENDA_STATE_LABEL[state],
    agendaVersion: i.agendaVersion,
    documents: { agendaDocUrl: i.agendaDocUrl, minutesDocUrl: i.minutesDocUrl },
    note: "Agenda and minutes are Google Drive documents; send their links to /api/leaders-meeting/documents. Actions, RAID and decisions are created in the app from the minutes.",
    agenda,
    markdown: agenda ? agendaMarkdown(i, agenda) : null,
  })
}
