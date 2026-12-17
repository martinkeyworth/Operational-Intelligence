import "server-only"
import { sql } from "drizzle-orm"
import { rows, type Row } from "@/lib/feeds/schema"
import { syntheticMeetings } from "./meeting-fixtures"
import { outcomeSignature, type Agenda, type MinutesCapture, type Outcome, type Person, type RaidMeeting } from "./meeting-shared"
import type { RaidItem } from "./raid-shared"
import { meetingMode } from "./schema"

export type MeetingLoad = { mode: "live" | "synthetic"; meetings: RaidMeeting[]; source: string }

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v))
const day = (v: unknown) => (v == null ? null : (iso(v) as string).slice(0, 10))

export async function loadMeetings(items: RaidItem[], nowMs = Date.now()): Promise<MeetingLoad> {
  if ((await meetingMode()) === "synthetic") return { mode: "synthetic", meetings: syntheticMeetings(items, nowMs), source: "Synthetic meetings (preview)" }
  const [ms, mins, outs] = await Promise.all([
    rows(sql`select * from raid_meetings order by week_of desc`),
    rows(sql`select * from raid_meeting_minutes order by id`),
    rows(sql`select * from raid_meeting_outcomes order by id`),
  ])
  const by = (list: Row[]) => {
    const m = new Map<number, Row[]>()
    for (const r of list) m.set(Number(r.meeting_id), [...(m.get(Number(r.meeting_id)) ?? []), r])
    return m
  }
  const [M, O] = [by(mins), by(outs)]
  return {
    mode: "live",
    source: "raid_meetings (derived)",
    meetings: ms.map((r) => {
      const id = Number(r.id)
      return {
        id,
        weekOf: day(r.week_of)!,
        meetingDate: day(r.meeting_date)!,
        heldAt: iso(r.held_at),
        chair: { name: String(r.chair_name), email: String(r.chair_email) },
        attendees: (r.attendees as Person[]) ?? [],
        apologies: (r.apologies as Person[]) ?? [],
        agenda: (r.agenda as Agenda | null) ?? null,
        agendaFrozenBy: (r.agenda_frozen_by as string | null) ?? null,
        dismissedDuplicates: (r.dismissed_duplicates as string[]) ?? [],
        minutes: (M.get(id) ?? []).map(
          (x): MinutesCapture => ({ id: Number(x.id), text: String(x.text), source: x.source as MinutesCapture["source"], fileName: (x.file_name as string | null) ?? null, capturedBy: String(x.captured_by), capturedAt: iso(x.captured_at)! }),
        ),
        outcomes: (O.get(id) ?? []).map(
          (x): Outcome => ({
            id: `${x.minutes_id}:${x.line}`,
            kind: x.kind as Outcome["kind"],
            minutesId: Number(x.minutes_id),
            line: Number(x.line),
            raw: String(x.raw),
            ref: (x.ref as string | null) ?? null,
            fields: x.fields as Record<string, string>,
            status: x.status as Outcome["status"],
            resolvedBy: (x.resolved_by as string | null) ?? null,
            resolvedAt: iso(x.resolved_at),
            note: (x.note as string | null) ?? null,
            resultRef: (x.result_ref as string | null) ?? null,
          }),
        ),
      }
    }),
  }
}

export async function insertMeetingWithAgenda(m: RaidMeeting, actor: string): Promise<number> {
  const [r] = await rows(sql`
    insert into raid_meetings (week_of, meeting_date, chair_name, chair_email, agenda, agenda_checksum, agenda_frozen_at, agenda_frozen_by, created_by)
    values (${m.weekOf}::date, ${m.meetingDate}::date, ${m.chair.name}, ${m.chair.email}, ${JSON.stringify(m.agenda)}::jsonb, ${m.agenda!.checksum}, now(), ${actor}, ${actor})
    returning id`)
  await rows(sql`insert into raid_events (item_id, actor, kind, reason, detail) values (null, ${actor}, 'meeting-agenda', ${`Agenda frozen for w/c ${m.weekOf}`}, ${JSON.stringify({ meetingId: Number(r.id), checksum: m.agenda!.checksum, counts: m.agenda!.counts })}::jsonb)`)
  return Number(r.id)
}

export async function saveAttendance(m: RaidMeeting, actor: string) {
  await rows(sql`update raid_meetings set held_at = ${m.heldAt}::timestamptz, attendees = ${JSON.stringify(m.attendees)}::jsonb, apologies = ${JSON.stringify(m.apologies)}::jsonb where id = ${m.id}`)
  await rows(sql`insert into raid_events (item_id, actor, kind, reason, detail) values (null, ${actor}, 'meeting-held', ${`Meeting w/c ${m.weekOf} held ${m.heldAt?.slice(0, 10)}`}, ${JSON.stringify({ meetingId: m.id, attendees: m.attendees, apologies: m.apologies })}::jsonb)`)
}

/** Inserts the capture and its proposals; returns the stored minutes id. */
export async function saveMinutes(meetingId: number, c: MinutesCapture, proposals: Outcome[], actor: string): Promise<number> {
  const [r] = await rows(sql`insert into raid_meeting_minutes (meeting_id, text, source, file_name, captured_by) values (${meetingId}, ${c.text}, ${c.source}, ${c.fileName}, ${c.capturedBy}) returning id`)
  const minutesId = Number(r.id)
  for (const o of proposals)
    await rows(sql`insert into raid_meeting_outcomes (meeting_id, minutes_id, line, kind, raw, ref, fields, signature, status, note)
      values (${meetingId}, ${minutesId}, ${o.line}, ${o.kind}, ${o.raw}, ${o.ref}, ${JSON.stringify(o.fields)}::jsonb, ${outcomeSignature(o)}, ${o.status}, ${o.note})`)
  await rows(sql`insert into raid_events (item_id, actor, kind, reason, detail) values (null, ${actor}, 'meeting-minutes', ${`Minutes captured (${c.source})`}, ${JSON.stringify({ meetingId, minutesId, proposals: proposals.length })}::jsonb)`)
  return minutesId
}

export async function resolveOutcomeRow(meetingId: number, o: Outcome) {
  const [minutesId, line] = o.id.split(":").map(Number)
  await rows(sql`update raid_meeting_outcomes set status = ${o.status}, resolved_by = ${o.resolvedBy}, resolved_at = ${o.resolvedAt}::timestamptz, note = ${o.note}, result_ref = ${o.resultRef}
    where meeting_id = ${meetingId} and minutes_id = ${minutesId} and line = ${line} and status = 'proposed'`)
}
