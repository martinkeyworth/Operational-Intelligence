import Link from "next/link"
import { loadPayOversight } from "@/lib/pay-oversight"

/** HR-only: who on the roster has open pay oversight items. Callers gate on canManagePayslips. */
export async function PeoplePayIndicators() {
  let items: Awaited<ReturnType<typeof loadPayOversight>>["items"] = []
  try {
    items = (await loadPayOversight()).items
  } catch {
    return null
  }
  const byPerson = new Map<number, { name: string; count: number }>()
  for (const i of items) {
    if (i.barberId == null || i.owner === "Record only" || i.category === "Scope") continue
    const name = i.title.split(/ w\/e |: /)[0]
    const cur = byPerson.get(i.barberId) ?? { name, count: 0 }
    cur.count++
    byPerson.set(i.barberId, cur)
  }
  if (byPerson.size === 0) return null
  return (
    <section aria-labelledby="people-pay" className="rounded-lg border border-border bg-card">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 id="people-pay" className="text-sm font-semibold text-foreground">Oversight · open pay items by person</h2>
        <Link href="/pay-oversight" className="text-sm text-foreground hover:underline">Queue</Link>
      </header>
      <ul className="flex flex-wrap gap-2 p-4">
        {[...byPerson].map(([id, p]) => (
          <li key={id}>
            <Link
              href={`/admin/team/${id}#pay-timeline`}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted"
            >
              {p.name}
              <span className="font-mono tabular-nums text-muted-foreground">{p.count}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
