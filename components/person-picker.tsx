import Link from "next/link"
import { ChevronRight } from "lucide-react"

type Person = { barberId: number; name: string; siteName: string }

export function PersonPicker({ people, hrefFor }: { people: Person[]; hrefFor: (id: number) => string }) {
  const sorted = [...people].sort((a, b) => a.siteName.localeCompare(b.siteName) || a.name.localeCompare(b.name))
  return (
    <div className="px-5 py-6 md:px-8">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {sorted.map((p) => (
          <li key={p.barberId}>
            <Link href={hrefFor(p.barberId)} className="flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-muted/50">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{p.siteName}</span>
              </span>
              <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
