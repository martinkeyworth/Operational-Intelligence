import "server-only"
import { and, eq, ilike, ne, or } from "drizzle-orm"
import { db } from "@/lib/db"
import { actions, barbers, decisions, sites } from "@/lib/db/schema"
import type { AccessUser } from "@/lib/access-types"
import { buildNavSections, isAdminUser, areaDisplayLabel } from "@/lib/nav"
import { FUNCTION_AREAS } from "@/lib/function-areas"
import { getStaffLinksForUser } from "@/lib/staff-links"
import { staffLinkHost } from "@/lib/staff-links-shared"
import { searchPayslips } from "@/lib/payslips"
import { raidKind } from "@/lib/raid-entry-shared"

export type SearchResultType = "Page" | "Person" | "Site" | "Action" | "Risk" | "Assumption" | "Issue" | "Dependency" | "Decision" | "Area" | "External" | "Payslip"

export type SearchResult = {
  type: SearchResultType
  title: string
  subtitle: string
  href: string
  external?: boolean
}

const LIMIT = 6

/**
 * Access-scoped global search. Scope rules (no permission changes — these
 * mirror the gates on the destination pages):
 * - Everyone: pages/sections from their own nav model (already access-filtered).
 * - Dashboard users (leadership): sites, functional areas, actions/risks/issues
 *   and decisions.
 * - Admins (company + dashboard): additionally people (barber records).
 * - Non-dashboard site managers: only the sites they manage.
 * - Barbers/apprentices: pages only — never people, governance, admin or wages.
 */
export async function searchForUser(user: AccessUser, raw: string): Promise<SearchResult[]> {
  const q = raw.trim().slice(0, 80)
  if (q.length < 2) return []
  const needle = q.toLowerCase()
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`
  const results: SearchResult[] = []

  const sections = buildNavSections(user)
  const seen = new Set<string>()
  for (const s of sections) {
    for (const item of s.items) {
      if (seen.has(item.href)) continue
      const hay = `${item.label} ${s.title} ${item.group ?? ""}`.toLowerCase()
      if (hay.includes(needle)) {
        seen.add(item.href)
        results.push({ type: "Page", title: item.label, subtitle: s.title, href: item.href })
      }
    }
  }

  for (const link of await getStaffLinksForUser(user)) {
    if (`${link.label} ${link.description ?? ""} ${staffLinkHost(link.url)}`.toLowerCase().includes(needle)) {
      results.push({
        type: "External",
        title: link.label,
        subtitle: `Staff tool · ${staffLinkHost(link.url)} · opens in new tab`,
        href: link.url,
        external: true,
      })
    }
  }

  const dashboard = Boolean(user.canViewDashboard)

  if (dashboard) {
    for (const a of FUNCTION_AREAS) {
      const label = areaDisplayLabel(a.key, a.label)
      if (`${label} ${a.key} ${a.ownerRole}`.toLowerCase().includes(needle)) {
        results.push({ type: "Area", title: label, subtitle: `Functional area · ${a.ownerRole}`, href: `/functions/${encodeURIComponent(a.key)}` })
      }
    }

    const [siteRows, actionRows, decisionRows] = await Promise.all([
      db
        .select({ id: sites.id, name: sites.name, location: sites.location })
        .from(sites)
        .where(or(ilike(sites.name, like), ilike(sites.location, like)))
        .limit(LIMIT),
      db
        .select({ id: actions.id, title: actions.title, area: actions.functionArea, type: actions.entryType, status: actions.status, owner: actions.owner })
        .from(actions)
        .where(and(ne(actions.status, "Proposed"), or(ilike(actions.title, like), ilike(actions.owner, like))))
        .limit(LIMIT * 2),
      db
        .select({ id: decisions.id, title: decisions.title, area: decisions.functionArea })
        .from(decisions)
        .where(ilike(decisions.title, like))
        .limit(LIMIT),
    ])
    for (const s of siteRows) {
      results.push({ type: "Site", title: s.name, subtitle: s.location, href: `/sites/${s.id}` })
    }
    for (const a of actionRows) {
      const type = (raidKind({ entryType: a.type }) ?? "Action") as SearchResultType
      results.push({
        type,
        title: a.title,
        subtitle: `${a.area} · ${a.status} · ${a.owner}`,
        href: `/governance?tab=actions&focus=${a.id}`,
      })
    }
    for (const d of decisionRows) {
      results.push({ type: "Decision", title: d.title, subtitle: d.area, href: "/governance?tab=decisions" })
    }
  } else if ((user.siteManagerSiteIds?.length ?? 0) > 0) {
    const ids = new Set(user.siteManagerSiteIds)
    const rows = await db
      .select({ id: sites.id, name: sites.name, location: sites.location })
      .from(sites)
      .where(or(ilike(sites.name, like), ilike(sites.location, like)))
      .limit(LIMIT)
    for (const s of rows.filter((r) => ids.has(r.id))) {
      results.push({ type: "Site", title: s.name, subtitle: "Your site", href: `/my-site/${s.id}` })
    }
  }

  if (isAdminUser(user)) {
    const people = await db
      .select({ id: barbers.id, name: barbers.name, role: barbers.role, site: sites.name })
      .from(barbers)
      .leftJoin(sites, eq(sites.id, barbers.siteId))
      .where(and(eq(barbers.active, true), ilike(barbers.name, like)))
      .limit(LIMIT)
    for (const p of people) {
      results.push({ type: "Person", title: p.name, subtitle: `${p.role}${p.site ? ` · ${p.site}` : ""}`, href: `/people/${p.id}` })
    }
  }

  // searchPayslips applies payslipSearchScope: HR everyone, a person their own,
  // everyone else an empty list (no count), so existence never leaks.
  for (const p of await searchPayslips(user, q, LIMIT)) {
    results.push({
      type: "Payslip",
      title: `${p.employee} · ${p.taxYear ? `${p.taxYear} wk ${p.taxWeek}` : "Payslip"}`,
      subtitle: `Paid ${p.payDate}`,
      href: `/payslips/${p.id}`,
    })
  }

  return results.slice(0, 30)
}
