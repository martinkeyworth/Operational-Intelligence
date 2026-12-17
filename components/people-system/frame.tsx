import Link from "next/link"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import type { AccessUser } from "@/lib/access-types"
import { PERSONAS, SITES, type PersonaKey } from "@/lib/people/fixtures"
import type { PeopleData } from "@/lib/people/types"
import { cn } from "@/lib/utils"

export function nameOf(data: PeopleData, id: string | null | undefined): string {
  if (!id) return "—"
  return data.people.find((p) => p.id === id)?.name ?? id
}

export function siteName(id: number | null | undefined): string {
  return SITES.find((s) => s.id === id)?.name ?? "—"
}

export const gbp = (n: number) => `£${n.toFixed(2)}`

export function hrefWith(path: string, persona: PersonaKey, asOf?: string) {
  const q = new URLSearchParams({ as: persona })
  if (asOf) q.set("asOf", asOf)
  return `${path}?${q.toString()}`
}

export function PeopleFrame({
  user,
  persona,
  path,
  asOf,
  title,
  subtitle,
  children,
}: {
  user: AccessUser
  persona: PersonaKey
  path: string
  asOf: string
  title: string
  subtitle?: string
  children: React.ReactNode
}) {
  return (
    <AppShell user={user}>
      <PageHeader
        meta={<Link href={hrefWith("/people-system", persona, asOf)} className="hover:underline">People system · Stage 10 exemplar</Link>}
        title={title}
        subtitle={subtitle}
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <div role="note" className="flex flex-col gap-1 rounded-md border border-border bg-muted px-4 py-3 text-sm leading-relaxed text-foreground">
          <p className="font-medium">Synthetic data only.</p>
          <p className="text-muted-foreground">
            Every person here is a made-up test record. Nothing reads or changes live staff, payslips or wages, the Stage 10 migration is not applied, and there is no send path to TaxAssist.
          </p>
        </div>

        <nav aria-label="View as" className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">View as</p>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(PERSONAS) as PersonaKey[]).map((k) => (
              <Link
                key={k}
                href={hrefWith(path, k, asOf)}
                aria-current={k === persona ? "true" : undefined}
                className={cn(
                  "rounded-full border px-3 py-1 text-sm",
                  k === persona ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted",
                )}
              >
                {PERSONAS[k].label}
              </Link>
            ))}
          </div>
        </nav>

        <form method="get" action={path} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <input type="hidden" name="as" value={persona} />
          <label className="flex flex-col gap-1 text-sm text-foreground">
            As of date
            <input type="date" name="asOf" defaultValue={asOf} className="h-9 rounded-md border border-input bg-background px-3 text-sm" />
          </label>
          <button type="submit" className="h-9 rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted">
            Show
          </button>
        </form>

        {children}
      </div>
    </AppShell>
  )
}

export function Panel({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        {description && <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}
