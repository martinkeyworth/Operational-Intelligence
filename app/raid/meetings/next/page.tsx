import Link from "next/link"
import { requireUser } from "@/lib/access"
import { canChair, canSeeMeetings, visibleAgenda } from "@/lib/raid/meeting-shared"
import { loadMeetingContext } from "@/lib/raid/meeting-page"
import { fmtDay, RaidFrame } from "@/components/raid/frame"
import { AgendaView } from "@/components/raid/meeting-view"
import { FreezeAgendaForm } from "@/components/raid/meeting-forms"

export const metadata = { title: "This week's RAID agenda" }
export const dynamic = "force-dynamic"

export default async function NextAgendaPage() {
  const user = await requireUser()
  if (!canSeeMeetings(user)) return <RaidFrame user={user} allowed={false} title="This week's agenda" mode="synthetic">{null}</RaidFrame>
  const ctx = await loadMeetingContext()
  const frozen = ctx.thisWeeksMeeting?.agenda ? ctx.thisWeeksMeeting : null
  return (
    <RaidFrame
      user={user}
      allowed
      active="/raid/meetings"
      mode={ctx.mode}
      title={`Agenda for ${fmtDay(ctx.liveAgenda.meetingDate)}`}
      subtitle="Generated live from the RAID log in the standard order. Freezing it stores this exact snapshot on the meeting record."
    >
      {frozen ? (
        <p className="text-sm text-foreground">
          This week&apos;s agenda is already frozen.{" "}
          <Link href={`/raid/meetings/${frozen.id}`} className="font-medium underline">
            Open the meeting record
          </Link>
          .
        </p>
      ) : (
        canChair(user) && <FreezeAgendaForm weekOf={ctx.thisWeek} />
      )}
      <AgendaView agenda={visibleAgenda(user, ctx.liveAgenda, ctx.raid.items)} frozen={false} />
    </RaidFrame>
  )
}
