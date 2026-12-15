"use client"

import Link from "next/link"
import { ChevronRight } from "lucide-react"
import type { NavSection } from "@/lib/nav"

type Crumb = { label: string; href?: string }

const SEGMENT_LABELS: Record<string, string> = {
  input: "Weekly input",
  plans: "Learning plans",
  rota: "Apprentice rota",
  hours: "Weekly hours",
  pay: "Pay",
  declarations: "Declarations",
  splits: "Team splits",
  team: "Team",
  edit: "Edit",
  new: "New",
}

function humanise(seg: string): string {
  const s = decodeURIComponent(seg)
  if (/^\d+$/.test(s) || /^\d{4}-\d{2}-\d{2}$/.test(s)) return s.length === 10 ? s : "Details"
  if (SEGMENT_LABELS[s]) return SEGMENT_LABELS[s]
  return s.replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase())
}

/** Front screen > Section > Page > sub-page, derived from the stage-1 nav model. */
export function buildCrumbs(
  sections: NavSection[],
  activeHref: string | null,
  pathname: string,
): Crumb[] {
  if (pathname === "/start") return []
  const crumbs: Crumb[] = [{ label: "Front screen", href: "/start" }]
  const section = sections.find((s) => s.items.some((i) => i.href === activeHref))
  const item = section?.items.find((i) => i.href === activeHref)
  if (!section || !item) {
    const segs = pathname.split("/").filter(Boolean)
    segs.forEach((seg, i) => {
      crumbs.push({ label: humanise(seg), href: "/" + segs.slice(0, i + 1).join("/") })
    })
  } else {
    const itemPath = item.href.split(/[?#]/)[0]
    if (section.items.length > 1 && section.title !== item.label) {
      crumbs.push({ label: section.title, href: section.href })
    }
    crumbs.push({ label: item.label, href: item.href })
    const rest = pathname.slice(itemPath.length).split("/").filter(Boolean)
    let acc = itemPath === "/" ? "" : itemPath
    for (const seg of rest) {
      acc += `/${seg}`
      crumbs.push({ label: humanise(seg), href: acc })
    }
  }
  const last = crumbs[crumbs.length - 1]
  if (last) delete last.href
  return crumbs
}

export function Breadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  if (crumbs.length < 2) return null
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap text-xs text-muted-foreground">
        {crumbs.map((c, i) => (
          <li key={`${c.label}-${i}`} className="flex items-center gap-1">
            {i > 0 && <ChevronRight className="h-3 w-3 shrink-0" aria-hidden />}
            {c.href ? (
              <Link href={c.href} className="hover:text-foreground hover:underline">
                {c.label}
              </Link>
            ) : (
              <span aria-current="page" className="font-medium text-foreground">
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
