"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { ChevronRight, Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { PEOPLE_TABS, inPeopleTab, type PeopleTab, type PersonStatus } from "@/lib/people-tab-shared"

export type DirectoryRow = {
  id: number
  name: string
  role: string
  siteName: string
  managerName: string | null
  status: PersonStatus
  isApprentice: boolean
  isSelf: boolean
  employmentLabel: string
  employmentUnevidenced: boolean
  employmentKind: string | null
}

export function PeopleDirectoryList({ people }: { people: DirectoryRow[] }) {
  const [query, setQuery] = useState("")
  const [site, setSite] = useState("all")
  const [showInactive, setShowInactive] = useState(false)
  const [tab, setTab] = useState<PeopleTab>("all")

  const sitesList = useMemo(() => Array.from(new Set(people.map((p) => p.siteName))).sort(), [people])
  const inactiveCount = people.filter((p) => p.status !== "Active").length

  const inScope = (p: DirectoryRow) => showInactive || p.status === "Active"
  const tabCount = (t: PeopleTab) => people.filter((p) => inScope(p) && inPeopleTab(t, p)).length

  const shown = people.filter((p) => {
    if (!inScope(p)) return false
    if (!inPeopleTab(tab, p)) return false
    if (site !== "all" && p.siteName !== site) return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    return [p.name, p.role, p.siteName, p.managerName ?? ""].some((v) => v.toLowerCase().includes(q))
  })

  return (
    <section aria-labelledby="directory-heading" className="flex flex-col gap-3">
      <div role="tablist" aria-label="Filter by current status" className="flex gap-1 overflow-x-auto rounded-lg border border-border bg-muted p-1">
        {PEOPLE_TABS.map((t) => {
          const selected = tab === t.key
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setTab(t.key)}
              className={`flex min-h-10 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium ${
                selected ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
              <span className="text-xs text-muted-foreground">{tabCount(t.key)}</span>
            </button>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Tabs filter by each person&apos;s current status. Earlier statuses stay in the history on their record.
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <h2 id="directory-heading" className="text-sm font-semibold text-foreground">
          {shown.length} {shown.length === 1 ? "person" : "people"}
        </h2>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative">
            <Label htmlFor="people-search" className="sr-only">
              Search people
            </Label>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id="people-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, role, site or manager"
              className="h-11 w-full pl-9 sm:w-64"
            />
          </div>
          <Label htmlFor="people-site" className="sr-only">
            Site
          </Label>
          <select
            id="people-site"
            value={site}
            onChange={(e) => setSite(e.target.value)}
            className="h-11 rounded-md border border-input bg-background px-3 text-sm text-foreground"
          >
            <option value="all">All sites</option>
            {sitesList.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {inactiveCount > 0 && (
            <div className="flex items-center gap-2">
              <Checkbox id="people-inactive" checked={showInactive} onCheckedChange={(v) => setShowInactive(Boolean(v))} />
              <Label htmlFor="people-inactive" className="text-sm text-muted-foreground">
                Show inactive ({inactiveCount})
              </Label>
            </div>
          )}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          No one matches.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {shown.map((p) => (
            <li key={p.id}>
              <Link
                href={`/people/${p.id}`}
                className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-secondary focus-visible:bg-secondary"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium text-foreground">
                    {p.name}
                    {p.isSelf && <span className="text-muted-foreground"> (you)</span>}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {p.role}
                    {p.isApprentice ? " · Apprentice" : ""} · {p.siteName}
                    {p.managerName ? ` · Manager ${p.managerName}` : " · No manager set"}
                  </span>
                  <span className={`truncate text-xs ${p.employmentUnevidenced ? "font-medium text-destructive" : "text-muted-foreground"}`}>
                    Employment: {p.employmentLabel}
                  </span>
                </div>
                {p.status !== "Active" && (
                  <span className="shrink-0 rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                    {p.status}
                  </span>
                )}
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
