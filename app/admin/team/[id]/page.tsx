import { notFound } from "next/navigation"
import Link from "next/link"
import { requireTeamAdmin, getAllUsers } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { getTeamMemberDetail } from "@/lib/team"
import { TeamMemberManager } from "@/components/team-member-manager"
import { isCalendarConfigured } from "@/lib/google-calendar"
import { ArrowLeft, Eye } from "lucide-react"
import { PayslipsCard } from "@/components/payslips-card"
import { getPayslipsFor } from "@/lib/payslips"
import { canManagePayslips } from "@/lib/access-rules"
import { loadPayTimelines } from "@/lib/pay-oversight"
import { PayTimeline } from "@/components/pay/pay-timeline"

export const dynamic = "force-dynamic"

export default async function TeamMemberPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const viewer = await requireTeamAdmin()
  const { id } = await params
  const barberId = Number(id)
  const detail = await getTeamMemberDetail(barberId)
  if (!detail) notFound()

  // null for team admins who aren't HR — the section is then not rendered at all.
  const [users, payslips, timelines] = await Promise.all([
    getAllUsers(),
    getPayslipsFor(viewer, barberId),
    // Pay is person + HR only: managers on this page do not see the timeline.
    canManagePayslips(viewer) ? loadPayTimelines([barberId]).catch(() => []) : Promise.resolve([]),
  ])
  const timeline = timelines[0] ?? null

  return (
    <>
      <PageHeader
        meta="Admin · Team Area"
        title={detail.self.barber.name}
        subtitle={`${detail.self.barber.role} · ${detail.self.barber.siteName}`}
      />
      <div className="flex items-center justify-between gap-3 px-5 py-4 md:px-8">
        <Link
          href="/admin/team"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Team Area
        </Link>
        <Link
          href={`/team?barber=${barberId}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground hover:underline"
        >
          <Eye className="h-4 w-4" /> Preview their Team Area
        </Link>
      </div>
      <div className="flex flex-col gap-6 px-5 pb-8 md:px-8">
        <TeamMemberManager
          detail={detail}
          users={users.map((u) => ({ id: u.id, name: u.name, email: u.email }))}
          calendarEnabled={isCalendarConfigured()}
        />
        {payslips && (
          <PayslipsCard
            barberId={barberId}
            payslips={payslips}
            isHr={canManagePayslips(viewer)}
            isSelf={false}
          />
        )}
        {timeline && <PayTimeline t={timeline} />}
      </div>
    </>
  )
}
