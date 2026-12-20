import Link from "next/link"
import { requireUser } from "@/lib/access"
import { isHrUser } from "@/lib/access-rules"
import { AppShell } from "@/components/app-shell"
import { AccessNotice } from "@/components/access-notice"
import { PageHeader } from "@/components/ui-bits"
import { loadPayOversight } from "@/lib/pay-oversight"
import { countByOwner, type OversightCategory, type OversightItem } from "@/lib/pay-oversight-shared"
import { Download } from "lucide-react"

export const dynamic = "force-dynamic"

const ORDER: OversightCategory[] = ["Hours", "Pay confirmation", "TaxAssist", "Payslip", "Pay terms", "Scope"]

export default async function PayOversightPage() {
  const user = await requireUser()
  if (!isHrUser(user))
    return (
      <AccessNotice
        user={user}
        meta="Oversight"
        title="Pay oversight"
        reason="Pay oversight is for HR (Martin, Cosmin, Luke). Your own pay items are in My actions."
      />
    )

  const { items } = await loadPayOversight()
  const open = items.filter((i) => i.owner !== "Record only")
  const groups = ORDER.map((c) => ({ c, list: items.filter((i) => i.category === c) })).filter((g) => g.list.length)

  return (
    <AppShell user={user}>
      <PageHeader
        meta="Oversight · HR / manager"
        title="Pay oversight"
        subtitle={`${open.length} open across the team. These are other people's actions — they are not added to your My actions. HR sees and chases; it cannot confirm for anyone.`}
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <section aria-labelledby="by-owner" className="rounded-lg border border-border bg-card">
          <header className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 id="by-owner" className="text-base font-semibold text-foreground">Awaiting whom</h2>
            <a
              href="/api/hr/pay-audit"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground hover:underline"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> HMRC pay audit CSV
            </a>
          </header>
          <ul className="flex flex-col divide-y divide-border">
            {countByOwner(open).map((o) => (
              <li key={o.owner} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span className="text-foreground">{o.owner}</span>
                <span className="font-mono tabular-nums text-muted-foreground">{o.count}</span>
              </li>
            ))}
          </ul>
        </section>
        {groups.map((g) => (
          <Group key={g.c} category={g.c} items={g.list} />
        ))}
      </div>
    </AppShell>
  )
}

function Group({ category, items }: { category: OversightCategory; items: OversightItem[] }) {
  const id = `cat-${category.replace(/\s+/g, "-").toLowerCase()}`
  return (
    <section aria-labelledby={id} className="rounded-lg border border-border bg-card">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 id={id} className="text-base font-semibold text-foreground">{category}</h2>
        <span className="font-mono text-sm tabular-nums text-muted-foreground">{items.length}</span>
      </header>
      <ul className="flex flex-col divide-y divide-border">
        {items.map((i) => (
          <li key={i.key}>
            <Link
              href={i.href}
              className="flex flex-col gap-1 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium text-foreground">{i.title}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">{i.detail}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">Awaiting {i.awaiting}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
