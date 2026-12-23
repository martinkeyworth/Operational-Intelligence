import Link from "next/link"
import { notFound } from "next/navigation"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import { Section } from "@/components/feeds/frame"
import { AgendaContents, AgendaStatus, DriveDocuments, InAppRecords } from "@/components/leaders-meeting/meeting-view"
import { DocLinkForm } from "@/components/leaders-meeting/doc-link-form"
import { STATUS_LABEL, fmtUk, isLeaderEmail } from "@/lib/leaders-meeting/meeting-shared"
import { loadAppRecords, loadInstance, loadMinutes } from "@/lib/leaders-meeting/store"

export const metadata = { title: "Leaders meeting" }
export const dynamic = "force-dynamic"

export default async function LeadersMeetingInstancePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  const leader = isLeaderEmail(user.email)
  if (!leader && !user.canViewDashboard)
    return <AccessNotice user={user} meta="Leaders meeting" title="Leaders meeting" reason="The leaders meeting is for the five leaders." />
  const { id } = await params
  const instance = await loadInstance(Number(id))
  if (!instance) notFound()
  const [minutes, records] = await Promise.all([loadMinutes(instance.id), loadAppRecords(instance.id)])
  return (
    <AppShell user={user}>
      <PageHeader
        meta={<Link href="/leaders-meeting" className="hover:underline">Leaders meeting</Link>}
        title={fmtUk(instance.startsAt)}
        subtitle={`${STATUS_LABEL[instance.status]} · chaired by Cosmin (COO)${instance.cancelledReason ? ` · ${instance.cancelledReason}` : ""}`}
      />
      <div className="flex flex-col gap-8">
        <Section title="Documents in Google Drive" description="The agenda and minutes are Drive documents. The app only stores their links. Muse places the files in Drive and sends the links.">
          <DriveDocuments instance={instance} />
          {leader && (
            <div className="grid gap-4 md:grid-cols-2">
              <DocLinkForm instanceId={instance.id} kind="agenda" current={instance.agendaDocUrl} />
              <DocLinkForm instanceId={instance.id} kind="minutes" current={instance.minutesDocUrl} />
            </div>
          )}
        </Section>

        <Section title="In-app records from the minutes" description="Actions, RAID items and decisions created or updated from this meeting's minutes. These are records in the app, not documents.">
          <InAppRecords records={records} minutes={minutes} />
        </Section>

        <Section title="Agenda contents" description="Built from the app's live RAID, actions and decisions. It refreshes until the meeting starts, then freezes. Cosmin's Muse sends the agenda to the leaders.">
          <AgendaStatus instance={instance} />
          <AgendaContents instance={instance} />
        </Section>
      </div>
    </AppShell>
  )
}
