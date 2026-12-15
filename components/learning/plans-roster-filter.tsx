"use client"

import { useMemo, useState } from "react"
import { Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { PlansRoster, type RosterRow } from "@/components/learning/plans-roster"

export function PlansRosterFilter({ rows }: { rows: RosterRow[] }) {
  const [q, setQ] = useState("")
  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    if (!term) return rows
    return rows.filter((r) =>
      [r.name, r.role, r.siteName, r.targetRoleTitle].some((v) => v?.toLowerCase().includes(term)),
    )
  }, [rows, q])

  const notSetUp = rows.filter((r) => !r.targetRoleTitle || r.targetRoleTitle === "—" || r.targetRoleTitle.toLowerCase().includes("not set")).length
  const allZero = rows.length > 0 && rows.every((r) => r.planProgressPct === 0)

  return (
    <div className="flex flex-col gap-4">
      {allZero && (
        <div className="rounded-lg border border-amber-500/50 bg-card p-4">
          <p className="text-sm font-semibold text-foreground">Development plans aren&apos;t set up yet</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {notSetUp > 0
              ? `${notSetUp} of ${rows.length} people have no target role, so progress shows 0%. `
              : "No plan items have been completed yet, so progress shows 0%. "}
            Next step: open a person below, choose their target role, and their plan items will appear. Progress
            updates as items are signed off at 1-2-1s.
          </p>
        </div>
      )}
      <div className="relative w-full sm:max-w-xs">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter by name, site or role"
          aria-label="Filter learning plans"
          className="pl-9 text-base sm:text-sm"
        />
      </div>
      {q && filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {`No one matches "${q}".`}
        </p>
      ) : (
        <PlansRoster rows={filtered} />
      )}
    </div>
  )
}
