import { notFound } from "next/navigation"
import { requireUser } from "@/lib/access"
import { AREA_OWNERS } from "@/lib/feeds/registry-shared"
import {
  MINUTES_GRAMMAR,
  OUTCOME_LABEL,
  canChair,
  canSeeMeetings,
  canSeeMinutes,
  visibleAgenda,
  visibleOutcomes,
  type Outcome,
} from "@/lib/raid/meeting-shared"
import { isoDay } from "@/lib/raid/raid-shared"
import { loadMeetingContext } from "@/lib/raid/meeting-page"
import { fmtDay, RaidFrame } from "@/components/raid/frame"
import { Section } from "@/components/feeds/frame"
import { AgendaView } from "@/components/raid/meeting-view"
import { AttendanceForm, MinutesForm, OutcomeControls } from "@/components/raid/meeting-forms"
import { cn } from "@/lib/utils"

export const metadata = { title: "RAID meeting record" }
export const dynamic = "force-dynamic"

const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))

const SOURCE_LABEL = { "muse-paste": "Pasted from Muse", "muse-import": "Imported Muse file", typed: "Typed in the app" } as const

function OutcomeRow({ o, meetingId, chair }: { o: Outcome; meetingId: number; chair: boolean }) {
  return (
    <li className="flex flex-col gap-2 px-3 py-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium text-foreground">
          {OUTCOME_LABEL[o.kind]}
          {o.ref ? ` on ${o.ref}` : ""}
        </span>
        <span
          className={cn(
            "rounded-full border px-2 py-0.5 text-xs",
            o.status === "confirmed" ? "border-primary/30 bg-primary/10 text-primary" : o.status === "proposed" ? "border-border text-foreground" : "border-border bg-muted text-muted-foreground",
          )}
        >
          {o.status}
        </span>
        <span className="font-mono text-xs text-muted-foreground">minutes {o.minutesId}, line {o.line}</span>
      </div>
      <p className="font-mono text-xs leading-relaxed text-muted-foreground">{o.raw}</p>
      {o.resolvedBy && (
        <p className="text-xs text-muted-foreground">
          {o.status} by {o.resolvedBy} {o.resolvedAt ? fmtTime(o.resolvedAt) : ""}
          {o.note ? `: ${o.note}` : ""}
          {o.resultRef ? ` (${o.resultRef})` : ""}
        </p>
      )}
      {chair && o.status === "proposed" && <OutcomeControls meetingId={meetingId} outcomeId={o.id} isNewItem={o.kind === "new-item"} />}
    </li>
  )
}

export default async function MeetingRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await requireUser()
  if (!canSeeMeetings(user)) return <RaidFrame user={user} allowed={false} title="RAID meeting" mode="synthetic">{null}</RaidFrame>
  const ctx = await loadMeetingContext()
  const m = ctx.meet.meetings.find((x) => x.id === Number(id))
  if (!m) notFound()
  const chair = canChair(user)
  const outcomes = visibleOutcomes(user, m, ctx.raid.items)
  const week = ctx.weeks.find((w) => w.weekOf === m.weekOf)
  const people = Object.values(AREA_OWNERS).map((o) => ({ name: o.name, email: o.email }))
  return (
    <RaidFrame
      user={user}
      allowed
      active="/raid/meetings"
      mode={ctx.mode}
      title={`RAID meeting, week of ${fmtDay(m.weekOf)}`}
      subtitle={`Scheduled ${fmtDay(m.meetingDate)}. Chair: ${m.chair.name}.`}
    >
      <dl className="grid gap-3 rounded-md border border-border p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Held</dt>
          <dd className="text-foreground">{m.heldAt ? fmtDay(m.heldAt.slice(0, 10)) : "Not recorded"}{week && week.status !== "held" && week.status !== "upcoming" ? ` (${week.status.replace(/-/g, " ")})` : ""}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Attendees</dt>
          <dd className="text-foreground">{m.attendees.map((p) => p.name).join(", ") || "—"}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Apologies</dt>
          <dd className="text-foreground">{m.apologies.map((p) => p.name).join(", ") || "—"}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">Agenda frozen by</dt>
          <dd className="text-foreground">{m.agendaFrozenBy ?? "—"}</dd>
        </div>
      </dl>

      {chair && !m.heldAt && (
        <Section title="Record the meeting" description="Who was there and who sent apologies. Required before minutes can be captured.">
          <AttendanceForm meetingId={m.id} people={people} defaultDate={isoDay(Date.now()) < m.meetingDate ? m.weekOf : m.meetingDate} />
        </Section>
      )}

      <Section title="Agenda snapshot" description="Exactly as generated from the RAID log when it was frozen. It can't be edited or regenerated.">
        {m.agenda ? <AgendaView agenda={visibleAgenda(user, m.agenda, ctx.raid.items)} frozen /> : <p className="text-sm text-destructive">No agenda was generated for this meeting.</p>}
      </Section>

      <Section title="Minutes" description="Kept as captured, with who captured them and when. New captures are added; earlier ones are never replaced.">
        {canSeeMinutes(user, m) ? (
          m.minutes.length ? (
            <ul className="flex flex-col gap-3">
              {m.minutes.map((c) => (
                <li key={c.id} className="flex flex-col gap-2 rounded-md border border-border p-3">
                  <p className="text-xs text-muted-foreground">
                    Capture {c.id}: {SOURCE_LABEL[c.source]}
                    {c.fileName ? ` (${c.fileName})` : ""}, by {c.capturedBy}, {fmtTime(c.capturedAt)}
                  </p>
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground">{c.text}</pre>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No minutes captured yet.</p>
          )
        ) : (
          <p className="text-sm text-muted-foreground">Full minutes are visible to the chair, Martin and attendees. Outcomes for your area are below.</p>
        )}
        {chair && m.heldAt && <MinutesForm meetingId={m.id} grammar={MINUTES_GRAMMAR} />}
      </Section>

      <Section title="Outcomes" description="Decisions, actions, new items, retests and closures found in the minutes. Each one changes the RAID log only when confirmed, using the normal RAID checks and duplicate checks.">
        {outcomes.length ? (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {outcomes.map((o) => (
              <OutcomeRow key={o.id} o={o} meetingId={m.id} chair={chair} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No outcomes recorded.</p>
        )}
      </Section>
    </RaidFrame>
  )
}
