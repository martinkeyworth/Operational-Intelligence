import { ShieldCheck } from "lucide-react"
import { requireOwner } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { getPayRateRows, londonToday } from "@/lib/pay-rates"
import { PayRateRow } from "@/components/pay-rate-row"

export const dynamic = "force-dynamic"

export default async function PayRatesPage() {
  await requireOwner()
  const rows = await getPayRateRows()
  const today = londonToday()
  const noRate = rows.filter((r) => r.isApprentice && !r.current).length

  return (
    <>
      <PageHeader
        meta="Owners only · Martin & Cosmin"
        title="Hourly Pay Rates"
        subtitle="Set the hourly rate for employed staff. Each change starts from a date you choose, so weeks already worked keep the rate that applied at the time."
      >
        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground">
          <ShieldCheck className="h-3.5 w-3.5" />
          Secure area
        </span>
      </PageHeader>

      <div className="flex flex-col gap-4 px-5 py-6 md:px-8">
        <p className="text-sm leading-relaxed text-muted-foreground">
          <span className="text-foreground">{rows.length}</span> active staff
          {noRate > 0 ? (
            <>
              {" · "}
              <span className="font-medium text-destructive">
                {noRate} apprentice{noRate === 1 ? "" : "s"} with no rate
              </span>
            </>
          ) : null}
        </p>

        <div className="flex flex-col gap-3">
          {rows.map((row) => (
            <PayRateRow key={row.barberId} row={row} today={today} />
          ))}
        </div>
      </div>
    </>
  )
}
