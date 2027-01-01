import Link from "next/link"
import { Lock, PencilLine } from "lucide-react"
import { requireUser } from "@/lib/access"
import { getTodayForBarber } from "@/lib/today"
import { loadBarberWeek } from "@/lib/takings-week"
import { barberAttestBlock } from "@/lib/takings-week-shared"
import { CONFIRM_PREVIEW_LOCK, TAKINGS_WEEK_MIGRATION_PENDING } from "@/lib/confirmation-store"
import { AppShell } from "@/components/app-shell"
import { DayBreakdownList } from "@/components/my-takings/day-breakdown-list"
import { WeeklyRtbPanel } from "@/components/my-takings/weekly-rtb-panel"
import { fmtDate, fmtGBP } from "@/lib/format"

export const metadata = {
  title: "My week's takings · LTZ",
  description: "Your takings for this week, day by day.",
}

const gbp = (n: number) => fmtGBP(n, { decimals: true })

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
  const weekData = await loadBarberWeek(data.barberId, data.weekEnding)

  const totals = weekData?.totals
  const rows: { label: string; value: number; inTotal: boolean }[] = totals
    ? [
        { label: "Cash", value: totals.cash, inTotal: true },
        { label: "Card", value: totals.card, inTotal: true },
        { label: "Tips", value: totals.tips, inTotal: false },
        { label: "No-shows", value: totals.noShows, inTotal: false },
        { label: "Retail sales", value: totals.retail, inTotal: false },
      ]
    : []

  const writesBlocked =
    process.env.VERCEL_ENV === "preview"
      ? CONFIRM_PREVIEW_LOCK
      : weekData && !weekData.schemaReady
        ? TAKINGS_WEEK_MIGRATION_PENDING
        : undefined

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
            <h2 className="text-sm font-semibold text-foreground">Week total (cash + card)</h2>
            <span className="text-2xl font-semibold tabular-nums text-foreground">{gbp(totals?.total ?? 0)}</span>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {rows.map((r) => (
              <div key={r.label} className="flex justify-between gap-2">
                <dt className="text-muted-foreground">
                  {r.label}
                  {r.inTotal ? null : <span className="sr-only"> (not in total)</span>}
                </dt>
                <dd className="tabular-nums text-foreground">{gbp(r.value)}</dd>
              </div>
            ))}
          </dl>
        </section>

        <DayBreakdownList labels={data.weekDays} days={weekData?.days ?? []} />

        {weekData ? (
          <WeeklyRtbPanel
            barberId={weekData.barberId}
            weekEnding={weekData.weekEnding}
            cashRent={weekData.weekly ? weekData.weekly.cashRent : null}
            cardRent={weekData.weekly ? weekData.weekly.cardRent : null}
            rentEdited={weekData.rentEdited}
            reconciliation={weekData.reconciliation}
            attestation={weekData.attestation}
            attestBlock={barberAttestBlock({
              locked: data.weekConfirmed,
              anyEntered: weekData.days.some((d) => d.state === "entered"),
            })}
            canEdit={!data.weekConfirmed}
            lockedReason={data.weekConfirmed ? "This week is locked, so RTB can't be changed." : undefined}
            writesBlocked={writesBlocked}
            varianceLines={weekData.varianceLines}
            varianceReady={weekData.varianceReady}
          />
        ) : null}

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
