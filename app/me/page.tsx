import Link from "next/link"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import { getMyWork } from "@/lib/my-work"
import { meHubCards, type MeCard } from "@/lib/hubs-shared"
import { ChevronRight } from "lucide-react"
import { isHrUser } from "@/lib/access-rules"
import { PayOversightCard } from "@/components/pay/pay-oversight-card"
import { MyWeeklyPay } from "@/components/pay/my-weekly-pay"
import { MY_HOLIDAYS_HREF, MY_HOLIDAYS_LABEL, hasMyHolidays } from "@/lib/my-holidays-shared"

export const metadata = {
  title: "Me · LTZ Governance",
  description: "Everything that needs you this week, in one place.",
}

export default async function MeHubPage() {
  const user = await requireUser()
  const work = await getMyWork(user)
  const cards = meHubCards(work, {
    isBarber: !!user.isBarber,
    hasBarberRecord: !!user.hasBarberRecord,
    managesTeam: !!user.managesTeam,
    canViewDashboard: !!user.canViewDashboard,
  })
  const total = cards.reduce((n, c) => n + c.count, 0)

  return (
    <AppShell user={user}>
      <PageHeader
        meta={work.weekLabel ?? "This week"}
        title={`Hi ${user.name.split(" ")[0]}`}
        subtitle={total === 0 ? "Nothing is waiting for you right now." : `${total} item${total === 1 ? "" : "s"} waiting for you.`}
      />
      <div className="grid grid-cols-1 gap-4 px-5 py-6 md:grid-cols-2 md:px-8 xl:grid-cols-3">
        <MyWeeklyPay user={{ id: user.id, name: user.name }} />
        {hasMyHolidays(user) && (
          <Link
            href={MY_HOLIDAYS_HREF}
            className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
          >
            <span className="flex flex-col gap-1">
              <span className="text-base font-semibold text-foreground">{MY_HOLIDAYS_LABEL}</span>
              <span className="text-sm leading-relaxed text-muted-foreground">
                Your balance, book holiday and see your requests.
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        )}
        {cards.map((c) => (
          <HubCard key={c.key} card={c} />
        ))}
        {isHrUser(user) && <PayOversightCard />}
      </div>
    </AppShell>
  )
}

function HubCard({ card }: { card: MeCard }) {
  return (
    <section aria-labelledby={`me-${card.key}`} className="flex flex-col rounded-lg border border-border bg-card">
      <header className="flex items-start justify-between gap-3 border-b border-border p-4">
        <div className="flex flex-col gap-1">
          <h2 id={`me-${card.key}`} className="text-base font-semibold text-foreground">
            {card.title}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">{card.description}</p>
        </div>
        <span
          className={`rounded-md px-2 py-0.5 font-mono text-sm tabular-nums ${card.count > 0 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
          aria-label={`${card.count} items`}
        >
          {card.count}
        </span>
      </header>
      {card.items.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Nothing due.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {card.items.map((i) => (
            <li key={i.key}>
              <Link
                href={i.href ?? card.href}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-medium text-foreground">{i.title}</span>
                  {i.detail && <span className="truncate text-xs text-muted-foreground">{i.detail}</span>}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link href={card.href} className="mt-auto border-t border-border px-4 py-3 text-sm font-medium text-primary hover:underline">
        {card.count > card.items.length ? `View all ${card.count}` : "Open"}
      </Link>
    </section>
  )
}
