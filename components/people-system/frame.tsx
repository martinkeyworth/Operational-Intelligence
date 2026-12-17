import Link from "next/link"
import { AppShell } from "@/components/app-shell"
import { PageHeader } from "@/components/ui-bits"
import type { AccessUser } from "@/lib/access-types"
import type { PeopleData } from "@/lib/people/types"

export function nameOf(data: PeopleData, id: string | null | undefined): string {
  if (!id) return "—"
  return data.people.find((p) => p.id === id)?.name ?? data.directory?.[id] ?? id
}

export function siteName(data: PeopleData, id: number | null | undefined): string {
  return data.sites.find((s) => s.id === id)?.name ?? "—"
}

export const gbp = (n: number) => `£${n.toFixed(2)}`

export function hrefWith(path: string, asOf?: string) {
  return asOf ? `${path}?${new URLSearchParams({ asOf }).toString()}` : path
}

export function PeopleFrame({
  user,
  path,
  asOf,
  title,
  subtitle,
  children,
}: {
  user: AccessUser
  path: string
  asOf: string
  title: string
  subtitle?: string
  children: React.ReactNode
}) {
  return (
    <AppShell user={user}>
      <PageHeader
        meta={<Link href={hrefWith("/people-system", asOf)} className="hover:underline">People system</Link>}
        title={title}
        subtitle={subtitle}
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <form method="get" action={path} className="flex flex-col gap-2 sm:flex-row sm:items-end">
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
