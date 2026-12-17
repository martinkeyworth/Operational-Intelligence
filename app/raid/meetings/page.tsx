import Link from "next/link"
import { requireUser } from "@/lib/access"
import { canSeeMeetings, hasFullMeetingAccess, visibleExceptions } from "@/lib/raid/meeting-shared"
import { loadMeetingContext } from "@/lib/raid/meeting-page"
import { fmtDay, RaidFrame } from "@/components/raid/frame"
import { Section } from "@/components/feeds/frame"
import { CadenceTable, ExceptionList, KpiGrid } from "@/components/raid/meeting-view"

export const metadata = { title: "Weekly RAID meeting" }
export const dynamic = "force-dynamic"

export default async function RaidMeetingsPage() {
  const user = await requireUser()
  const allowed = canSeeMeetings(user)
  if (!allowed) return <RaidFrame user={user} allowed={false} title="Weekly RAID meeting" mode="synthetic">{null}</RaidFrame>
  const ctx = await loadMeetingContext()
  const full = hasFullMeetingAccess(user)
  return (
    <RaidFrame
      user={user}
      allowed
      active="/raid/meetings"
      mode={ctx.mode}
      title="Weekly RAID meeting"
      subtitle="Chaired by Cosmin every Tuesday. The agenda comes straight from the RAID log, minutes are captured from Muse, and every outcome is confirmed into the log with an audit trail."
    >
      <div className="flex flex-col gap-3 rounded-md border border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-0.5 text-sm">
          <p className="font-medium text-foreground">This week: meeting on {fmtDay(ctx.liveAgenda.meetingDate)}</p>
          <p className="text-muted-foreground">
            {ctx.thisWeeksMeeting?.agenda ? "Agenda frozen." : "Agenda not frozen yet."} {ctx.thisWeeksMeeting?.heldAt ? "Held." : "Not recorded as held."}
          </p>
        </div>
        <Link
          href={ctx.thisWeeksMeeting ? `/raid/meetings/${ctx.thisWeeksMeeting.id}` : "/raid/meetings/next"}
          className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground sm:w-auto"
        >
          {ctx.thisWeeksMeeting ? "Open this week's meeting" : "View this week's agenda"}
        </Link>
      </div>

      {full && (
        <Section title="Cadence exceptions" description="Missed, late or minutes-less weeks, and outcomes left unconfirmed. Shown to Cosmin and Martin.">
          <ExceptionList exceptions={visibleExceptions(user, ctx.weeks)} />
        </Section>
      )}

      <Section title="Meeting KPIs" description="Derived from meeting records and the RAID log.">
        <KpiGrid k={ctx.kpis} />
      </Section>

      <Section title="Cadence proof" description="One row per week: whether the meeting happened on time, the agenda was generated, minutes were captured, and how overdue items and escalations moved since the previous meeting.">
        <CadenceTable weeks={ctx.weeks} />
      </Section>
    </RaidFrame>
  )
}
