import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { fmtGBP } from "@/lib/format"
import type { DayBreakdown } from "@/lib/takings-week-shared"

const gbp = (n: number) => fmtGBP(n, { decimals: true })

export type DayLabel = { date: string; weekday: string; dayNum: number | string; isToday: boolean }

/** Every selectable day with its entered breakdown; unentered days say so instead of showing £0. */
export function DayBreakdownList({ labels, days }: { labels: DayLabel[]; days: DayBreakdown[] }) {
  const byDate = new Map(days.map((d) => [d.date, d]))
  return (
    <section className="flex flex-col gap-2" aria-labelledby="days-heading">
      <h2 id="days-heading" className="text-sm font-semibold text-foreground">
        Days
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {labels.map((l) => {
          const d = byDate.get(l.date)
          const entered = d?.state === "entered"
          return (
            <li key={l.date}>
              <Link href={`/today?day=${l.date}`} className="flex flex-col gap-2 px-4 py-3 text-sm hover:bg-muted">
                <span className="flex items-center justify-between gap-3">
                  <span className="font-medium text-foreground">
                    {l.weekday} {l.dayNum}
                    {l.isToday ? <span className="ml-2 text-xs font-normal text-muted-foreground">Today</span> : null}
                  </span>
                  <span className="flex items-center gap-2">
                    {entered && d ? (
                      <span className="font-semibold tabular-nums text-foreground">{gbp(d.total)}</span>
                    ) : (
                      <span className="text-muted-foreground">Nothing entered</span>
                    )}
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                  </span>
                </span>
                {entered && d ? (
                  <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs sm:grid-cols-5">
                    <Item label="Cash" value={gbp(d.cash)} />
                    <Item label="Card" value={gbp(d.card)} />
                    <Item label="Tips" value={gbp(d.tips)} muted />
                    <Item label="No-shows" value={gbp(d.noShows)} muted />
                    <Item label="Retail" value={`${gbp(d.retail)}${d.retailItems ? ` · ${d.retailItems}` : ""}`} muted />
                  </dl>
                ) : null}
              </Link>
            </li>
          )
        })}
      </ul>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Day total = cash + card. Tips (100% yours), unconfirmed no-shows and retail sales (100% the business) are shown
        alongside but aren&apos;t part of the total.
      </p>
    </section>
  )
}

function Item({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex flex-col">
      <dt className="text-muted-foreground">
        {label}
        {muted ? <span className="sr-only"> (not in total)</span> : null}
      </dt>
      <dd className="tabular-nums text-foreground">{value}</dd>
    </div>
  )
}
