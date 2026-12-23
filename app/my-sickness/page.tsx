import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { SicknessCard } from "@/components/team-self-service"
import { resolveBarberForUser, getBarberSelfView, getMySicknessRecords } from "@/lib/team"
import { sortMySickness, MY_SICKNESS_LABEL } from "@/lib/my-sickness-shared"
import { fmtDate } from "@/lib/format"

export const dynamic = "force-dynamic"
export const metadata = { title: "My sickness" }

export default async function MySicknessPage() {
  const user = await requireUser()
  const barber = await resolveBarberForUser({ id: user.id, name: user.name, email: user.email })
  const self = barber ? await getBarberSelfView(barber.id) : null

  if (!self) {
    return (
      <AppShell user={user}>
        <PageHeader meta="Sickness" title={MY_SICKNESS_LABEL} subtitle="Your own sickness record." />
        <div className="px-5 py-6 md:px-8">
          <Card className="p-4 text-sm leading-relaxed text-muted-foreground">
            There is no personal record linked to your login yet, so sickness can&apos;t be reported here. Ask HR to
            link your record.
          </Card>
        </div>
      </AppShell>
    )
  }

  const records = sortMySickness(await getMySicknessRecords(self.barber.id))

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Sickness"
        title={MY_SICKNESS_LABEL}
        subtitle="Report sickness and see your own record. Managers and HR review sickness separately."
      />
      <div className="grid grid-cols-1 gap-4 px-5 py-6 md:grid-cols-2 md:px-8">
        <SicknessCard self={self} readOnly={false} />
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground">Your sickness records</h2>
          {records.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No sickness recorded this year or last.</p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-border">
              {records.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                  <span className="flex min-w-0 flex-col">
                    <span className="text-foreground">
                      {fmtDate(r.startDate)}
                      {r.endDate !== r.startDate ? ` to ${fmtDate(r.endDate)}` : ""}
                    </span>
                    {r.reason && <span className="truncate text-xs text-muted-foreground">{r.reason}</span>}
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block tabular-nums text-foreground">
                      {r.days} day{r.days === 1 ? "" : "s"}
                    </span>
                    <span className="block text-xs text-muted-foreground">{r.status}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </AppShell>
  )
}
