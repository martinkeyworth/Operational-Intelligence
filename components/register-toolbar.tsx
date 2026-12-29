"use client"

import { useMemo, useState } from "react"
import { Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { isClosedAction, isOpenAction } from "@/lib/numbers-shared"

type Filterable = {
  title: string
  status: string
  description?: string | null
  ownerLabel?: string | null
  siteName?: string | null
  functionArea?: string | null
}

export function matchesQuery(item: Filterable, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [item.title, item.description, item.ownerLabel, item.siteName, item.functionArea, item.status]
    .filter(Boolean)
    .some((v) => String(v).toLowerCase().includes(q))
}

/** Closed items hidden by default; text filter across title/owner/site/area. */
export function useRegisterFilter<T extends Filterable>(items: T[]) {
  const [query, setQuery] = useState("")
  const [showClosed, setShowClosed] = useState(false)
  const openCount = items.filter((i) => isOpenAction(i.status)).length
  const closedCount = items.filter((i) => isClosedAction(i.status)).length
  const visible = useMemo(
    () =>
      items.filter(
        (i) => (showClosed || !isClosedAction(i.status)) && matchesQuery(i, query),
      ),
    [items, query, showClosed],
  )
  return { query, setQuery, showClosed, setShowClosed, openCount, closedCount, visible }
}

export function RegisterToolbar({
  query,
  onQueryChange,
  showClosed,
  onShowClosedChange,
  openCount,
  closedCount,
  placeholder = "Filter by title, owner, site…",
  className,
}: {
  query: string
  onQueryChange: (v: string) => void
  showClosed: boolean
  onShowClosedChange: (v: boolean) => void
  openCount: number
  closedCount: number
  placeholder?: string
  className?: string
}) {
  return (
    <div className={cn("flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between", className)}>
      <div className="relative w-full sm:max-w-xs">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={placeholder}
          aria-label="Filter register"
          className="h-9 pl-8"
        />
      </div>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span>
          <span className="font-semibold text-foreground">{openCount}</span> open
          {" · "}
          <span className="font-semibold text-foreground">{closedCount}</span> closed
        </span>
        <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-foreground">
          <input
            type="checkbox"
            checked={showClosed}
            onChange={(e) => onShowClosedChange(e.target.checked)}
            className="h-4 w-4 accent-primary"
          />
          Show closed
        </label>
      </div>
    </div>
  )
}
