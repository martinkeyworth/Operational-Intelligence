import Link from "next/link"
import { ChevronLeft, Download } from "lucide-react"
import { requirePayAdmin } from "@/lib/access"
import { PageHeader } from "@/components/ui-bits"
import { Card } from "@/components/ui/card"
import { buttonVariants } from "@/components/ui/button"
import { londonToday } from "@/lib/pay-rates"
import { fmtMoney } from "@/lib/pay-shared"
import { loadNmwReport } from "@/lib/nmw/server"
import { POPULATION_CAVEAT } from "@/lib/nmw/history-shared"
import { NmwPersonCard } from "@/components/nmw/nmw-person-card"

export const dynamic = "force-dynamic"

export const metadata = { title: "National Minimum Wage check" }

export default async function NmwPage() {
  await requirePayAdmin()
  const report = await loadNmwReport(londonToday())
  const t = report.totals

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-6">
      <Link href="/admin/compliance" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" aria-hidden />
        Compliance
      </Link>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <PageHeader
          title="National Minimum Wage check"
          subtitle={`Every pay period from ${report.windowStart} to ${report.generatedOn}, checked against the rate in force at the start of the period.`}
        />
        <a href="/api/hr/hmrc-extract" className={buttonVariants({ className: "w-full sm:w-auto" })}>
          <Download className="size-4" aria-hidden />
          Download HMRC extract
        </a>
      </div>

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="People" value={String(t.people)} />
        <Stat label="Below NMW" value={String(t.below)} note={t.below ? `${fmtMoney(t.shortfall)} short` : undefined} tone={t.below ? "bad" : undefined} />
        <Stat label="Zero headroom" value={String(t.zeroHeadroom)} note="2p/h or less above" />
        <Stat label="Insufficient data" value={String(t.insufficient)} note="not checked — not a pass" tone={t.insufficient ? "warn" : undefined} />
      </dl>

      {report.completenessNote ? (
        <p role="status" className="text-pretty rounded-md border border-border bg-muted p-3 text-sm font-medium leading-relaxed text-foreground">
          {report.completenessNote}
        </p>
      ) : null}
      <p className="text-pretty text-sm leading-relaxed text-muted-foreground">{POPULATION_CAVEAT}</p>

      <section aria-label="People" className="flex flex-col gap-3">
        {report.people.map((p) => (
          <NmwPersonCard key={p.barberId ?? p.name} person={p} />
        ))}
      </section>
    </main>
  )
}

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "bad" | "warn" }) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={`text-2xl font-semibold tabular-nums ${tone === "bad" ? "text-destructive" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : ""}`}>
        {value}
      </dd>
      {note ? <dd className="text-xs text-muted-foreground">{note}</dd> : null}
    </Card>
  )
}
