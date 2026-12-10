import { ShieldCheck } from "lucide-react"
import { requirePayAdmin } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { getMinimumWageBands, getPayRateRows, londonToday } from "@/lib/pay-rates"
import { PayRateRow } from "@/components/pay-rate-row"
import { MinWagePanel } from "@/components/min-wage-panel"

export const dynamic = "force-dynamic"

export default async function PayRatesPage() {
  await requirePayAdmin()
  const [rows, bands] = await Promise.all([getPayRateRows(), getMinimumWageBands()])
  const today = londonToday()

  const employed = rows.filter((r) => r.current)
  const below = employed.filter((r) => r.minimum.below).length
  const unconfirmed = employed.filter((r) => !r.current?.acknowledgedAt).length
  const noRate = rows.filter((r) => r.isApprentice && !r.current).length

  return (
    <>
      <PageHeader
        meta="HR · Martin, Cosmin & Luke"
        title="Hourly Pay"
        subtitle="Set each employee's hourly rate and contracted weekly hours. Changes start from a date you choose, so weeks already worked keep the terms that applied. Employees confirm their terms in their Team Area."
      >
        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground">
          <ShieldCheck className="h-3.5 w-3.5" />
          Secure area
        </span>
      </PageHeader>

      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <MinWagePanel bands={bands} today={today} />

        <section className="flex flex-col gap-3" aria-labelledby="staff-pay-heading">
          <div className="flex flex-col gap-1">
            <h2 id="staff-pay-heading" className="text-sm font-semibold text-foreground">
              Staff pay
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              <span className="text-foreground">{employed.length}</span> on hourly pay
              {below > 0 && (
                <span className="font-medium text-destructive">
                  {" · "}
                  {below} below minimum wage
                </span>
              )}
              {unconfirmed > 0 && (
                <span className="text-foreground">
                  {" · "}
                  {unconfirmed} awaiting employee confirmation
                </span>
              )}
              {noRate > 0 && (
                <span className="font-medium text-destructive">
                  {" · "}
                  {noRate} apprentice{noRate === 1 ? "" : "s"} with no rate
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-col gap-3">
            {rows.map((row) => (
              <PayRateRow key={row.barberId} row={row} today={today} />
            ))}
          </div>
        </section>
      </div>
    </>
  )
}
