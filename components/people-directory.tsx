"use client"

import { useMemo, useState } from "react"
import { ChevronRight, Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { UserAccessCard } from "@/components/user-access-card"
import type { AccessUser } from "@/lib/access-types"

const TEST_ACCOUNT = /(^|[^a-z])(v0test|qa[-_.]|test[-_.+]|demo)|@example\./i

function isTestAccount(u: AccessUser) {
  return TEST_ACCOUNT.test(u.email ?? "") || /\b(test|qa)\b/i.test(u.name ?? "")
}

export function PeopleDirectory({ users }: { users: AccessUser[] }) {
  const [query, setQuery] = useState("")
  const [showTest, setShowTest] = useState(false)

  const testCount = useMemo(() => users.filter(isTestAccount).length, [users])
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return users.filter((u) => {
      if (!showTest && isTestAccount(u)) return false
      if (!q) return true
      return `${u.name ?? ""} ${u.email ?? ""}`.toLowerCase().includes(q)
    })
  }, [users, query, showTest])

  const company = visible.filter((u) => u.isCompany)
  const external = visible.filter((u) => !u.isCompany)

  return (
    <div className="flex flex-col gap-8 px-5 py-6 md:px-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or email"
            aria-label="Search people"
            className="pl-9"
          />
        </div>
        <div className="flex items-center gap-2">
          <Checkbox id="show-test" checked={showTest} onCheckedChange={(v) => setShowTest(v === true)} />
          <Label htmlFor="show-test" className="text-sm font-normal text-muted-foreground">
            Show test/QA accounts ({testCount})
          </Label>
        </div>
      </div>

      <PeopleGroup title="Company team" users={company} empty="No company users match." />
      <PeopleGroup title="External / barbers" users={external} empty="No external accounts match." />
    </div>
  )
}

function PeopleGroup({ title, users, empty }: { title: string; users: AccessUser[]; empty: string }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold text-foreground">
        {title} ({users.length})
      </h2>
      {users.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {users.map((u) => (
            <li key={u.id}>
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{u.name || u.email}</span>
                    <span className="block truncate text-xs text-muted-foreground">{u.email}</span>
                  </span>
                  {u.suspended && (
                    <span className="rounded bg-destructive/15 px-2 py-0.5 text-[11px] font-medium text-destructive">Suspended</span>
                  )}
                  {u.canViewDashboard && (
                    <span className="hidden rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground sm:inline">Dashboard</span>
                  )}
                </summary>
                <div className="px-2 pb-3 md:px-4">
                  <UserAccessCard user={u} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
