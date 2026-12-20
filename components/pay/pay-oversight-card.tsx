import Link from "next/link"
import { ChevronRight, Eye } from "lucide-react"
import { loadPayOversight } from "@/lib/pay-oversight"
import { countByOwner } from "@/lib/pay-oversight-shared"

/**
 * HR-only oversight summary for Me / This week. These items belong to other
 * people (or to HR as a team) — they are NOT in the viewer's My actions.
 * Callers must gate on isHrUser.
 */
export async function PayOversightCard() {
  let items: Awaited<ReturnType<typeof loadPayOversight>>["items"] = []
  try {
    items = (await loadPayOversight()).items
  } catch (e) {
    console.error("[pay-oversight] card failed", e)
    return null
  }
  const open = items.filter((i) => i.owner !== "Record only")
  const owners = countByOwner(open)

  return (
    <section aria-labelledby="pay-oversight-card" className="flex flex-col rounded-lg border border-border bg-card">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 flex-col">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Oversight · HR / manager
          </span>
          <h2 id="pay-oversight-card" className="text-base font-semibold text-foreground">
            Pay, payslips and confirmations
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {"Other people's items — not in your My actions."}
          </p>
        </div>
        <span className="font-mono text-2xl tabular-nums text-foreground">{open.length}</span>
      </header>
      <ul className="flex flex-col divide-y divide-border">
        {owners.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">Nothing is waiting.</li>}
        {owners.map((o) => (
          <li key={o.owner} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
            <span className="min-w-0 text-foreground">Awaiting {o.owner}</span>
            <span className="font-mono tabular-nums text-muted-foreground">{o.count}</span>
          </li>
        ))}
      </ul>
      <Link
        href="/pay-oversight"
        className="mt-auto flex items-center justify-between gap-2 border-t border-border px-4 py-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
      >
        Open pay oversight queue <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </section>
  )
}
