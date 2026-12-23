import Link from "next/link"
import { ChevronRight, Download } from "lucide-react"
import { Card } from "@/components/ui/card"
import { buttonVariants } from "@/components/ui/button"
import { fmtMoney } from "@/lib/pay-shared"
import type { NmwComplianceSummary } from "@/lib/nmw/summary-shared"

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

export function NmwComplianceSummaryCard({
  summary,
  windowStart,
  completenessNote,
}: {
  summary: NmwComplianceSummary
  windowStart: string
  completenessNote: string | null
}) {
  const s = summary
  return (
    <Card className="flex flex-col gap-4 p-5" aria-labelledby="nmw-summary-heading">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <h2 id="nmw-summary-heading" className="text-base font-semibold text-foreground">
            National Minimum Wage
          </h2>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            {plural(s.people, "person")} checked, every pay period since {windowStart}.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <a href="/api/hr/hmrc-extract" className={buttonVariants({ variant: "outline", className: "w-full sm:w-auto" })}>
            <Download className="size-4" aria-hidden />
            HMRC extract
          </a>
          <Link href="/admin/compliance/nmw" className={buttonVariants({ className: "w-full sm:w-auto" })}>
            Full check
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Figure
          label="Below NMW"
          value={plural(s.weeksBelow, "period")}
          note={s.weeksBelow ? `${plural(s.peopleBelow.length, "person")} · ${fmtMoney(s.shortfall)} short` : "None found"}
          tone={s.weeksBelow ? "bad" : undefined}
        />
        <Figure
          label="Zero headroom"
          value={plural(s.weeksZeroHeadroom, "period")}
          note={`${plural(s.peopleZeroHeadroom, "person")} · 2p/h or less above`}
        />
        <Figure
          label="Insufficient data"
          value={plural(s.weeksInsufficient, "period")}
          note={`${plural(s.peopleInsufficient, "person")} · not checked, not a pass`}
          tone={s.weeksInsufficient ? "warn" : undefined}
        />
      </dl>

      {s.peopleBelow.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-foreground">Paid below minimum wage</h3>
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {s.peopleBelow.map((p) => (
              <li key={p.barberId ?? p.name} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="text-foreground">
                  {p.barberId ? (
                    <Link href={`/hr-report/${p.barberId}`} className="font-medium underline-offset-4 hover:underline">
                      {p.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{p.name}</span>
                  )}
                  <span className="text-muted-foreground"> · {plural(p.weeks, "period")}</span>
                </span>
                <span className="font-semibold tabular-nums text-destructive">{fmtMoney(p.shortfall)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {completenessNote ? (
        <p role="status" className="text-pretty rounded-md border border-border bg-muted p-3 text-sm leading-relaxed text-foreground">
          {completenessNote}
        </p>
      ) : null}
    </Card>
  )
}

function Figure({ label, value, note, tone }: { label: string; value: string; note: string; tone?: "bad" | "warn" }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-3">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd
        className={`text-xl font-semibold tabular-nums ${tone === "bad" ? "text-destructive" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : "text-foreground"}`}
      >
        {value}
      </dd>
      <dd className="text-xs text-muted-foreground">{note}</dd>
    </div>
  )
}
