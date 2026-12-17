import Link from "next/link"
import { ChevronRight, Lock, PencilLine } from "lucide-react"
import { requireUser } from "@/lib/access"
import { getTodayForBarber } from "@/lib/today"
import { AppShell } from "@/components/app-shell"
import { fmtDate, fmtGBP } from "@/lib/format"

export const metadata = {
  title: "My week's takings · LTZ",
  description: "Your takings for this week, day by day.",
}

export default async function MyTakingsPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>
}) {
  const user = await requireUser()
  const { week } = await searchParams
  // A week-ending date selects that week; getTodayForBarber only honours the
  // current week or an unconfirmed last week, and otherwise falls back to today.
  const data = await getTodayForBarber(user, week)

  const rows: { label: string; value: number }[] = [
    { label: "Cash", value: data.weekCash },
    { label: "Card", value: data.weekCard },
    { label: "Tips", value: data.weekTips },
    { label: "No-shows", value: data.weekNoShows },
    { label: "Retail sales", value: data.weekRetailSales },
  ]

  return (
    <AppShell user={user}>
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold text-balance">My week&apos;s takings</h1>
          <p className="text-sm text-muted-foreground">Week ending {fmtDate(data.weekEnding)}</p>
        </header>

        {data.weekConfirmed ? (
          <p className="flex items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
            <Lock className="size-4" aria-hidden="true" />
            Your manager has confirmed this week, so it&apos;s locked. Ask them if something needs changing.
          </p>
        ) : null}

        <section className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">Week total</h2>
            <span className="text-2xl font-semibold tabular-nums text-foreground">{fmtGBP(data.weekTotal)}</span>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {rows.map((r) => (
              <div key={r.label} className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{r.label}</dt>
                <dd className="tabular-nums text-foreground">{fmtGBP(r.value)}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-foreground">Days</h2>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {data.weekDays.map((d) => (
              <li key={d.date}>
                <Link
                  href={`/today?day=${d.date}`}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted"
                >
                  <span className="text-foreground">
                    {d.weekday} {d.dayNum}
                    {d.isToday ? <span className="ml-2 text-xs text-muted-foreground">Today</span> : null}
                  </span>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    {d.hasEntries ? "Entered" : "Nothing entered"}
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        {!data.weekConfirmed ? (
          <Link
            href={`/today?day=${data.selectedDate}`}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground sm:w-auto sm:self-start"
          >
            <PencilLine className="size-4" aria-hidden="true" />
            {data.selectedDate === data.today ? "Enter today's takings" : "Enter takings for this week"}
          </Link>
        ) : null}
      </main>
    </AppShell>
  )
}
