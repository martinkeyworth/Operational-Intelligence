import Link from "next/link"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/access"
import { AppShell } from "@/components/app-shell"
import { loadRoutedItems } from "@/lib/routing/server"
import { ageLabel, ageOf } from "@/lib/routing/ageing-shared"
import { oversight, oversightCounts, type RoutedCategory, type OversightFilter } from "@/lib/routing/routing-shared"
import { Badge } from "@/components/ui/badge"

export const metadata = {
  title: "All actions (oversight) · LTZ Governance",
  description: "Every routed action with its owner. Oversight only, never counted in your personal actions.",
}

type SP = Promise<{ owner?: string; category?: string; site?: string; only?: string }>

const ONLY = ["overdue", "escalated", "unrouted"] as const

export default async function OversightPage({ searchParams }: { searchParams: SP }) {
  const user = await requireUser()
  if (!user.canViewDashboard) redirect("/my-work")
  const sp = await searchParams

  const { items, people, dir } = await loadRoutedItems()
  const filter: OversightFilter = {
    ownerUserId: sp.owner || undefined,
    category: (sp.category as RoutedCategory) || undefined,
    siteId: sp.site ? Number(sp.site) : undefined,
    only: ONLY.includes(sp.only as (typeof ONLY)[number]) ? (sp.only as OversightFilter["only"]) : undefined,
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date())
  const rows = oversight(items, filter)
  const counts = oversightCounts(items)
  const nameOf = new Map(people.map((p) => [p.userId, p.name]))
  const categories = [...new Set(items.map((i) => i.category))].sort()
  const owners = [...new Set(items.flatMap((i) => i.ownerUserIds))]
    .map((id) => ({ id, name: nameOf.get(id) ?? id }))
    .sort((a, b) => a.name.localeCompare(b.name))

  return (
    <AppShell user={user}>
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-8">
        <header className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Oversight</p>
          <h1 className="text-balance text-2xl font-semibold">All actions</h1>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            Every open action and the person it is routed to. Seeing it here does not make it yours: only{" "}
            <Link href="/my-work" className="underline underline-offset-4">My actions</Link> and your badge count
            what is assigned or escalated to you.
          </p>
        </header>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Total", counts.total, ""],
            ["Overdue", counts.overdue, "overdue"],
            ["Escalated", counts.escalated, "escalated"],
            ["Unrouted", counts.unrouted, "unrouted"],
          ].map(([label, n, only]) => (
            <Link
              key={label as string}
              href={only ? `/my-work/oversight?only=${only}` : "/my-work/oversight"}
              className="flex flex-col gap-1 rounded-md border bg-card p-3 text-card-foreground hover:bg-muted"
            >
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{n}</dd>
            </Link>
          ))}
        </dl>

        <form className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end" method="get">
          <label className="flex flex-col gap-1 text-sm">
            Owner
            <select name="owner" defaultValue={sp.owner ?? ""} className="h-9 rounded-md border bg-background px-2">
              <option value="">Anyone</option>
              {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Area
            <select name="category" defaultValue={sp.category ?? ""} className="h-9 rounded-md border bg-background px-2">
              <option value="">All areas</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Site
            <select name="site" defaultValue={sp.site ?? ""} className="h-9 rounded-md border bg-background px-2">
              <option value="">All sites</option>
              {Object.entries(dir.siteNames).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Show
            <select name="only" defaultValue={sp.only ?? ""} className="h-9 rounded-md border bg-background px-2">
              <option value="">Everything</option>
              {ONLY.map((o) => <option key={o} value={o}>{o[0].toUpperCase() + o.slice(1)} only</option>)}
            </select>
          </label>
          <button type="submit" className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">
            Filter
          </button>
        </form>

        <section aria-label="Routed actions" className="flex flex-col divide-y rounded-md border">
          {rows.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">Nothing matches these filters.</p>
          ) : (
            rows.map((i) => (
              <article key={i.key} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{i.category}</Badge>
                    {i.unrouted && <Badge variant="destructive">Unrouted</Badge>}
                    {i.escalated && <Badge variant="secondary">Escalated</Badge>}
                    {i.overdue && <Badge variant="secondary">Overdue</Badge>}
                    {(() => {
                      const age = ageOf(i, today)
                      return age?.outstanding ? <Badge variant="secondary">{ageLabel(age)}</Badge> : null
                    })()}
                    {i.raidItemId ? (
                      <Link href={`/raid/${i.raidItemId}`} className="text-xs font-medium underline underline-offset-4">
                        RAID #{i.raidItemId}
                      </Link>
                    ) : null}
                  </div>
                  {i.href ? (
                    <Link href={i.href} className="font-medium underline-offset-4 hover:underline">{i.title}</Link>
                  ) : (
                    <p className="font-medium">{i.title}</p>
                  )}
                  {i.detail && <p className="text-sm text-muted-foreground">{i.detail}</p>}
                  <p className="text-xs text-muted-foreground">Why: {i.reason}</p>
                </div>
                <p className="shrink-0 text-sm sm:text-right">
                  <span className="text-muted-foreground">Owner </span>
                  <span className="font-medium">
                    {i.unrouted ? i.ownerLabel : i.ownerUserIds.map((id) => nameOf.get(id) ?? id).join(" / ")}
                  </span>
                </p>
              </article>
            ))
          )}
        </section>
      </main>
    </AppShell>
  )
}
