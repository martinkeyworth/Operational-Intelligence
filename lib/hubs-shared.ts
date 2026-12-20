// Pure composition for the Me and This week hubs. No I/O: the pages load
// data through the existing loaders (getMyWork, getSubmissionStatus) and pass
// it here, so access and grouping rules are unit-testable.

import { isChaseable, leadEmailForSubmission } from "@/lib/lead-routing-shared"

export type HubLink = { key: string; title: string; detail: string; href: string | null }

export type MeCard = {
  key: "submit" | "actions" | "takings" | "payslips" | "team" | "unrouted"
  title: string
  description: string
  href: string
  count: number
  items: HubLink[]
}

type WorkLike = {
  assigned: { id: number; title: string; areaLabel: string; dueDate: string | null; overdue: boolean }[]
  submissions: { key: string; label: string; detail: string; href: string }[]
  payslipTasks: { key?: string; payslipId?: number; title?: string; detail?: string; href?: string }[]
  holidays: HubLink[]
  takings: HubLink[]
  confirmations: HubLink[]
  unrouted: HubLink[]
}

type MeFlags = { isBarber: boolean; hasBarberRecord: boolean; managesTeam: boolean; canViewDashboard: boolean }

const MAX_ITEMS = 5

/** Cards for /me. Only cards that apply to this person are returned; a card
 *  with zero items still shows when the role owns it (so "nothing due" is
 *  visible), except the unrouted queue which only shows when non-empty. */
export function meHubCards(work: WorkLike, flags: MeFlags): MeCard[] {
  const cards: MeCard[] = []

  const submitItems: HubLink[] = [
    ...work.submissions.map((s) => ({ key: s.key, title: s.label, detail: s.detail, href: s.href })),
    ...work.confirmations,
  ]
  cards.push({
    key: "submit",
    title: "To submit or confirm",
    description: "Weekly figures and sign-offs routed to you.",
    href: "/my-work",
    count: submitItems.length,
    items: submitItems.slice(0, MAX_ITEMS),
  })

  if (flags.isBarber) {
    cards.push({
      key: "takings",
      title: "My takings",
      description: "Your own daily and weekly takings.",
      href: "/my-takings",
      count: work.takings.length,
      items: work.takings.slice(0, MAX_ITEMS),
    })
  }

  cards.push({
    key: "payslips",
    title: "Payslips to confirm",
    description: "Payslips waiting for your confirmation.",
    href: "/payslips",
    count: work.payslipTasks.length,
    items: work.payslipTasks.slice(0, MAX_ITEMS).map((t, i) => ({
      key: t.key ?? `payslip-${t.payslipId ?? i}`,
      title: t.title ?? "Payslip",
      detail: t.detail ?? "",
      href: t.href ?? "/payslips",
    })),
  })

  cards.push({
    key: "actions",
    title: "My actions",
    description: "Actions you own, overdue first.",
    href: "/my-work",
    count: work.assigned.length,
    items: [...work.assigned]
      .sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"))
      .slice(0, MAX_ITEMS)
      .map((a) => ({
        key: `action-${a.id}`,
        title: a.title,
        detail: `${a.areaLabel}${a.dueDate ? ` · due ${a.dueDate}` : ""}${a.overdue ? " · overdue" : ""}`,
        href: `/actions/${a.id}`,
      })),
  })

  if (flags.managesTeam || flags.canViewDashboard || work.holidays.length > 0) {
    cards.push({
      key: "team",
      title: "My team",
      description: "Holiday requests and people items for your reports.",
      href: flags.canViewDashboard ? "/approvals" : "/learning/plans",
      count: work.holidays.length,
      items: work.holidays.slice(0, MAX_ITEMS),
    })
  }

  if (work.unrouted.length > 0) {
    cards.push({
      key: "unrouted",
      title: "Unrouted queue",
      description: "Items with no owner, waiting for you to assign.",
      href: "/my-work",
      count: work.unrouted.length,
      items: work.unrouted.slice(0, MAX_ITEMS),
    })
  }

  return cards
}

// ---------------------------------------------------------------------------
// This week
// ---------------------------------------------------------------------------

export type WeekItemLike = {
  key: string
  category: string
  label: string
  detail: string
  submitted: boolean
  awaitingConfirmation: boolean
  confirmed?: boolean
  siteId: number | null
}

export type WeekState = "done" | "awaiting-confirmation" | "outstanding" | "overdue"

export type WeekViewer = { email: string; canViewDashboard: boolean; siteIds: number[] }

/** Which submission items this viewer may see on /this-week.
 *  Dashboard: everything. Site managers: their own sites' items. Functional
 *  leads: group items (no site) whose responsible lead is them. */
export function thisWeekVisible<T extends WeekItemLike>(items: T[], viewer: WeekViewer): T[] {
  if (viewer.canViewDashboard) return items
  const email = viewer.email.toLowerCase()
  const sites = new Set(viewer.siteIds)
  return items.filter((i) =>
    i.siteId != null ? sites.has(i.siteId) : leadEmailForSubmission(i).toLowerCase() === email,
  )
}

export function weekState(i: WeekItemLike, pastDeadline: boolean): WeekState {
  if (i.submitted) return "done"
  if (i.awaitingConfirmation) return "awaiting-confirmation"
  return pastDeadline ? "overdue" : "outstanding"
}

/** `chased` is the existing chase rule (not submitted and not confirmed); the
 *  hub only displays it and never changes who is chased. */
export type WeekGroup<T> = {
  category: string
  total: number
  done: number
  items: (T & { state: WeekState; chased: boolean })[]
}

const STATE_ORDER: Record<WeekState, number> = { overdue: 0, outstanding: 1, "awaiting-confirmation": 2, done: 3 }

/** Group by category, preserving first-seen category order; within a group
 *  the items that need attention come first. */
export function groupThisWeek<T extends WeekItemLike>(items: T[], pastDeadline: boolean): WeekGroup<T>[] {
  const groups: WeekGroup<T>[] = []
  const byCat = new Map<string, WeekGroup<T>>()
  for (const i of items) {
    let g = byCat.get(i.category)
    if (!g) {
      g = { category: i.category, total: 0, done: 0, items: [] }
      byCat.set(i.category, g)
      groups.push(g)
    }
    const state = weekState(i, pastDeadline)
    g.total += 1
    if (state === "done") g.done += 1
    g.items.push({ ...i, state, chased: isChaseable(i) })
  }
  for (const g of groups) g.items.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state])
  return groups
}
