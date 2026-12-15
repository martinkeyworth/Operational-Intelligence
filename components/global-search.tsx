"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { ExternalLink, Search } from "lucide-react"
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import type { SearchResult } from "@/lib/search"

export function GlobalSearch({ className }: { className?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reqId = useRef(0)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const runSearch = (q: string) => {
    setQuery(q)
    setActive(0)
    if (timer.current) clearTimeout(timer.current)
    if (q.trim().length < 2) {
      setResults([])
      setLoading(false)
      return
    }
    setLoading(true)
    timer.current = setTimeout(async () => {
      const id = ++reqId.current
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`)
        const data = (await res.json()) as { results: SearchResult[] }
        if (id === reqId.current) setResults(data.results ?? [])
      } catch {
        if (id === reqId.current) setResults([])
      } finally {
        if (id === reqId.current) setLoading(false)
      }
    }, 200)
  }

  const go = (r: SearchResult) => {
    setOpen(false)
    setQuery("")
    setResults([])
    if (r.external) {
      window.open(r.href, "_blank", "noopener,noreferrer")
      return
    }
    router.push(r.href)
  }

  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActive((a) => Math.min(a + 1, results.length - 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === "Enter") {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      const r = results[active]
      if (r) go(r)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "flex h-9 items-center gap-2 rounded-md border border-border bg-background px-3 text-sm text-muted-foreground hover:text-foreground",
          className,
        )}
        aria-label="Search"
      >
        <Search className="h-4 w-4" />
        <span className="hidden sm:inline">Search…</span>
        <kbd className="ml-auto hidden rounded border border-border px-1.5 text-[10px] font-medium sm:inline">
          Ctrl K
        </kbd>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-[15%] translate-y-0 gap-0 p-0 sm:max-w-lg">
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">
            Search pages, people, sites, actions, risks, decisions and functional areas you have access to.
          </DialogDescription>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="h-4 w-4 text-muted-foreground" aria-hidden />
            <input
              autoFocus
              value={query}
              onChange={(e) => runSearch(e.target.value)}
              onKeyDown={onInputKey}
              placeholder="Search pages, people, sites, actions…"
              aria-label="Search"
              role="combobox"
              aria-expanded={results.length > 0}
              aria-controls="global-search-results"
              aria-activedescendant={results[active] ? `gs-${active}` : undefined}
              className="h-12 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <ul id="global-search-results" role="listbox" className="max-h-80 overflow-y-auto p-1">
            {query.trim().length < 2 ? (
              <li className="px-3 py-6 text-center text-xs text-muted-foreground">Type at least 2 characters.</li>
            ) : loading && results.length === 0 ? (
              <li className="px-3 py-6 text-center text-xs text-muted-foreground">Searching…</li>
            ) : results.length === 0 ? (
              <li className="px-3 py-6 text-center text-xs text-muted-foreground">No results.</li>
            ) : (
              results.map((r, i) => (
                <li
                  key={`${r.type}-${r.href}-${r.title}`}
                  id={`gs-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(r)}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-md px-3 py-2",
                    i === active ? "bg-accent text-accent-foreground" : "text-foreground",
                  )}
                >
                  <span className="w-16 shrink-0 rounded border border-border px-1.5 py-0.5 text-center text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    {r.type}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{r.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {r.external ? r.subtitle : `${r.subtitle} · ${r.href.split("?")[0]}`}
                    </span>
                  </span>
                  {r.external && <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="External link" />}
                </li>
              ))
            )}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  )
}
