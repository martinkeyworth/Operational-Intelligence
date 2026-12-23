import Link from "next/link"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { HolidayCard } from "@/components/team-self-service"
import { HolidayEntitlementCard } from "@/components/holiday-entitlement-card"
import { getHolidayRecord } from "@/lib/holiday"
import { londonToday } from "@/lib/pay-rates"
import { resolveBarberForUser, getBarberSelfView, getMyHolidayRequests } from "@/lib/team"
import { canSeeHolidayApprovals } from "@/lib/nav"
import { entitlementUnit, groupMyRequests, holidayYearLabel, type MyRequestRow } from "@/lib/my-holidays-shared"
import { fmtDate } from "@/lib/format"

export const dynamic = "force-dynamic"
export const metadata = { title: "My holidays" }

export default async function MyHolidaysPage() {
  const user = await requireUser()
  const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })
  const self = barber ? await getBarberSelfView(barber.id) : null

  if (!self) {
    return (
      <AppShell user={user}>
        <PageHeader meta="Holidays" title="My holidays" subtitle="Your own holiday balance and requests." />
        <div className="px-5 py-6 md:px-8">
          <Card className="p-4 text-sm leading-relaxed text-muted-foreground">
            There is no personal record linked to your login yet, so holiday can&apos;t be booked here. Ask HR to link
            your record.
          </Card>
        </div>
      </AppShell>
    )
  }

  const isApprentice = self.barber.isApprentice
  const [requests, record] = await Promise.all([
    getMyHolidayRequests(self.barber.id),
    isApprentice ? getHolidayRecord(self.barber.id, londonToday()) : Promise.resolve(null),
  ])
  const groups = groupMyRequests(requests)
  const unit = entitlementUnit(isApprentice)
  const year = Number(londonToday().slice(0, 4))

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Holidays"
        title="My holidays"
        subtitle={
          unit === "hours"
            ? "Your holiday entitlement in hours, your requests and their status."
            : `${self.holiday.remaining} of ${self.holiday.allowance} days left this leave year.`
        }
      />
      <div className="flex flex-col gap-4 px-5 py-6 md:px-8">
        <p className="text-sm font-medium text-foreground">
          {holidayYearLabel(year)}
          <span className="font-normal text-muted-foreground">
            {unit === "hours"
              ? " · your hours accrue from 1 January and the balance resets each year."
              : " · your balance resets on 1 January."}
          </span>
        </p>
        {canSeeHolidayApprovals(user) && (
          <p className="text-sm leading-relaxed text-muted-foreground">
            This page is for your own holiday only. Requests from people you approve are in{" "}
            <Link href="/approvals" className="font-medium text-primary underline-offset-2 hover:underline">
              Approvals
            </Link>
            .
          </p>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <div id="holiday">
            <HolidayCard self={self} readOnly={false} />
          </div>
          {record && <HolidayEntitlementCard record={record} />}
          {!isApprentice && (
            <Card className="p-4 text-sm leading-relaxed text-muted-foreground">
              <h2 className="mb-1 text-sm font-semibold text-foreground">Entitlement</h2>
              {self.holiday.allowance} days allowance for this leave year
              {self.holiday.allowance === 28 ? " (suggested — not a statutory figure)" : ""}. {self.holiday.taken} booked
              or taken, {self.holiday.remaining} left. 25 December and 1 January are the only recognised days off;
              other bank holidays follow the rota.
            </Card>
          )}
        </div>
        <section aria-labelledby="my-requests" className="flex flex-col gap-3">
          <h2 id="my-requests" className="text-base font-semibold text-foreground">
            My requests
          </h2>
          <RequestGroup title="Pending" rows={groups.pending} empty="No requests waiting for a decision." />
          <RequestGroup title="Approved" rows={groups.approved} empty="No approved holiday." />
          <RequestGroup title="Declined" rows={groups.declined} empty="No declined requests." />
        </section>
      </div>
    </AppShell>
  )
}

function RequestGroup({ title, rows, empty }: { title: string; rows: MyRequestRow[]; empty: string }) {
  return (
    <Card className="p-0">
      <h3 className="flex items-center justify-between border-b border-border px-4 py-3 text-sm font-semibold text-foreground">
        {title}
        <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">
          {rows.length}
        </span>
      </h3>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-0.5 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <span className="font-medium text-foreground">
                {fmtDate(r.startDate)} to {fmtDate(r.endDate)}
              </span>
              <span className="text-muted-foreground">
                {r.days} day{r.days === 1 ? "" : "s"}
                {r.reason ? ` · ${r.reason}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
