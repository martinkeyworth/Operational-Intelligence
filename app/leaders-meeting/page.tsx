import Link from "next/link"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import { Section } from "@/components/feeds/frame"
import { AGENDA_STATE_LABEL, STATUS_LABEL, agendaState, fmtUk, heldMeasure, isLeaderEmail, nextMeetingDate } from "@/lib/leaders-meeting/meeting-shared"
import { LM_MIGRATION_PENDING, leadersMeetingSchemaReady, loadInstances } from "@/lib/leaders-meeting/store"

export const metadata = { title: "Leaders meeting" }
export const dynamic = "force-dynamic"

export default async function LeadersMeetingPage() {
  const user = await requireUser()
  if (!isLeaderEmail(user.email) && !user.canViewDashboard)
    return <AccessNotice user={user} meta="Leaders meeting" title="Leaders meeting" reason="The leaders meeting is for the five leaders." />
  const ready = await leadersMeetingSchemaReady()
  const instances = await loadInstances()
  const now = Date.now()
  const held = heldMeasure(instances, now)
  const next = nextMeetingDate(now)
  return (
    <AppShell user={user}>
      <PageHeader
        meta="Programme"
        title="Leaders meeting"
        subtitle="First meeting Tuesday 29 December 2026 at 08:30, then every Monday at 08:30 (UK time) from 4 January 2027. Cosmin chairs it. The agenda and minutes are Google Drive documents. Actions, RAID and decisions are kept in the app."
      />
      {!ready && <p className="rounded-md border border-border px-4 py-3 text-sm text-muted-foreground">{LM_MIGRATION_PENDING}</p>}
      <div className="flex flex-col gap-8">
        <Section title="Cadence" description="Held meetings out of those due in the last four weeks.">
          <p className="text-sm text-foreground">
            {held.held} of {held.due} held &middot; next meeting {next}
          </p>
        </Section>
        <Section title="Meetings" description="Each meeting is created ahead of time with its agenda, which refreshes hourly until the meeting starts.">
          {instances.length === 0 ? (
            <p className="text-sm text-muted-foreground">No meetings created yet. The hourly job creates the next one.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
              {instances.map((i) => (
                <li key={i.id}>
                  <Link href={`/leaders-meeting/${i.id}`} className="flex flex-col gap-1 p-4 hover:bg-muted md:flex-row md:items-center md:gap-4">
                    <span className="text-sm font-medium text-foreground md:flex-1">{fmtUk(i.startsAt)}</span>
                    <span className="text-xs text-muted-foreground">{STATUS_LABEL[i.status]}</span>
                    <span className="text-xs text-muted-foreground">{AGENDA_STATE_LABEL[agendaState(i)]}</span>
                    <span className="text-xs text-muted-foreground">
                      Agenda doc {i.agendaDocUrl ? "linked" : "not linked"} &middot; minutes doc {i.minutesDocUrl ? "linked" : "not linked"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </AppShell>
  )
}
