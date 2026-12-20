// Client-safe navigation model. The front screen (/start) tiles and the
// AppShell navigation are both built from this one file so they always show
// the same destinations for the same person. Visibility uses the existing
// access flags only — page-level guards remain the real authorisation.

import {
  ClipboardList,
  Inbox,
  CalendarCheck,
  ClipboardCheck,
  Clock,
  CalendarClock,
  Thermometer,
  Percent,
  UserRound,
  Plane,
  CalendarDays,
  MessagesSquare,
  Store,
  ClipboardEdit,
  Crown,
  LayoutDashboard,
  Target,
  Map,
  FileText,
  LifeBuoy,
  CalendarRange,
  LayoutGrid,
  Users,
  UserPlus,
  UserSearch,
  Megaphone,
  GraduationCap,
  Armchair,
  Banknote,
  Building2,
  Compass,
  ShieldAlert,
  Settings,
  Workflow,
  type LucideIcon,
} from "lucide-react"
import { canSeeApprenticeRota } from "./access-rules"
import { canSeeAutomationHub } from "./ownership-shared"
import { canSeeFeedHealth, canSeeFeeds } from "./feeds/access-shared"
import { canSeeRaid } from "./raid/raid-shared"

export type NavUser = {
  email?: string
  isCompany?: boolean
  isOwner?: boolean
  canViewDashboard?: boolean
  isBarber?: boolean
  hasBarberRecord?: boolean
  managesTeam?: boolean
  isHrLead?: boolean
  managedSiteIds?: number[]
  siteManagerSiteIds?: number[]
}

export type NavItem = {
  href: string
  label: string
  icon: LucideIcon
  // Optional sub-heading (e.g. the leader who owns a functional area).
  group?: string
}

export type NavSection = {
  id: string
  title: string
  // Shorter label for the mobile tab strip.
  shortTitle?: string
  icon: LucideIcon
  // Where the section (and its front-screen tile) lands.
  href: string
  description: string
  items: NavItem[]
}

// Functional areas grouped under the leader who owns them. Display-only: the
// area keys, aliases and scoring in lib/function-areas.ts are unchanged.
export const AREA_LEADER_GROUPS: { leader: string; areas: string[] }[] = [
  { leader: "Luke · CPO (People)", areas: ["HR"] },
  { leader: "Ravi · CTO (Training)", areas: ["Training"] },
  {
    leader: "Mario · Brand & Operations",
    areas: ["Capacity", "RTB", "Subletting", "Marketing"],
  },
  { leader: "Martin · CEO (Strategy)", areas: ["Strategy"] },
]

const AREA_DISPLAY_LABELS: Record<string, string> = {
  RTB: "Revenue to Business (RTB)",
  Training: "Training",
  Strategy: "Expansion — actions & risks",
}

/** User-facing label for a functional area (nav, hub cards, area page title). */
export function areaDisplayLabel(key: string, fallback: string): string {
  return AREA_DISPLAY_LABELS[key] ?? fallback
}

export function isAdminUser(user: NavUser): boolean {
  return Boolean(user.isCompany && user.canViewDashboard)
}

/** A non-dashboard user who runs a site (named manager or Manager role).
 *  Plain barbers are excluded — the same rule gates /my-site by direct URL. */
export function isSiteManagerUser(user: NavUser): boolean {
  if (user.canViewDashboard) return false
  return (user.siteManagerSiteIds?.length ?? 0) > 0
}

/** Where the weekly site check lives for this user, or null if not theirs. */
export function weeklySiteCheckHref(user: NavUser): string | null {
  if (user.canViewDashboard) return "/data-entry"
  if (!isSiteManagerUser(user)) return null
  const siteId = user.siteManagerSiteIds?.[0]
  return siteId ? `/my-site/${siteId}` : null
}

export function canSeeHolidayApprovals(user: NavUser): boolean {
  return Boolean(
    user.canViewDashboard || user.managesTeam || isSiteManagerUser(user),
  )
}

export function buildNavSections(user: NavUser): NavSection[] {
  const sections: NavSection[] = []
  const dashboard = Boolean(user.canViewDashboard)
  const siteCheckHref = weeklySiteCheckHref(user)

  if (user.isBarber) {
    sections.push({
      id: "today",
      title: "My takings",
      shortTitle: "My takings",
      icon: ClipboardList,
      href: "/today",
      description: "Log today's cuts, no-shows, tips and retail, and check your week.",
      items: [
        { href: "/today", label: "Enter today's takings", icon: ClipboardList },
        { href: "/my-takings", label: "My week's takings", icon: ClipboardList },
      ],
    })
  }

  const actionItems: NavItem[] = [
    { href: "/my-work", label: "My actions", icon: Inbox },
  ]
  if (canSeeHolidayApprovals(user)) {
    actionItems.push({ href: "/approvals", label: "Holiday approvals", icon: CalendarCheck })
  }
  if (user.managesTeam && !dashboard) {
    actionItems.push({ href: "/learning/plans", label: "Team 1-2-1s", icon: ClipboardCheck })
  }
  // Rota is operational (managers + HR); hours and wages feed pay, so HR only.
  if (user.isOwner || user.isHrLead) {
    actionItems.push({ href: "/team/hours", label: "Apprentice hours", icon: Clock })
  }
  // Rota: the five leaders, or the manager of an apprentice's site (Martin, Dec 2026).
  if (
    canSeeApprenticeRota({
      id: "",
      email: user.email,
      isCompany: Boolean(user.isCompany),
      isOwner: Boolean(user.isOwner),
      isHrLead: Boolean(user.isHrLead),
      canViewDashboard: Boolean(user.canViewDashboard),
      managedSiteIds: user.managedSiteIds,
      siteManagerSiteIds: user.siteManagerSiteIds,
    })
  ) {
    actionItems.push({ href: "/team/rota", label: "Apprentice rota", icon: CalendarClock })
  }
  if (user.managesTeam || user.isOwner || user.isHrLead) {
    actionItems.push({ href: "/team/sickness", label: "Sickness & SSP", icon: Thermometer })
  }
  // % splits: HR edit everyone's on Profit split; other managers see their own
  // direct reports read-only. Listed here so both are in the sidebar and search
  // (Stage 1 left Profit Split only as a tab inside Admin).
  if (user.isOwner || user.isHrLead) {
    actionItems.push({ href: "/admin/splits", label: "Profit splits", icon: Percent })
  } else if (user.managesTeam) {
    actionItems.push({ href: "/team/splits", label: "Team splits", icon: Percent })
  }
  sections.push({
    id: "actions",
    title: "My actions",
    icon: Inbox,
    href: "/my-work",
    description: "Actions assigned to you and anything awaiting your review.",
    items: actionItems,
  })

  if (user.isBarber || user.hasBarberRecord) {
    sections.push({
      id: "development",
      title: "My development",
      shortTitle: "Development",
      icon: UserRound,
      href: "/team",
      description: "CPD and training, 360, 1-2-1s, your learning plan, holiday and sickness.",
      items: [
        { href: "/team", label: "Overview", icon: UserRound },
        { href: "/team#holiday", label: "Holiday & sickness", icon: Plane },
        { href: "/team#one-to-one", label: "1-2-1s", icon: CalendarDays },
        { href: "/team#three-sixty", label: "360 feedback", icon: MessagesSquare },
        { href: "/team#my-development", label: "CPD & training", icon: GraduationCap },
      ],
    })
  }

  if (dashboard) {
    sections.push({
      id: "leadership",
      title: "Leadership",
      icon: Crown,
      href: "/",
      description: "Group overview, the 2030 plan, roadmap and continuity reporting.",
      items: [
        { href: "/", label: "Group overview", icon: LayoutDashboard, group: "Overview" },
        { href: "/plan", label: "2030 Plan", icon: Target, group: "Overview" },
        { href: "/roadmap", label: "Growth Roadmap", icon: Map, group: "Overview" },
        { href: "/reports", label: "All reports", icon: FileText, group: "Continuity & reporting" },
        { href: "/continuity", label: "Continuity Briefing", icon: LifeBuoy, group: "Continuity & reporting" },
        { href: "/reports/submissions", label: "Submissions", icon: ClipboardCheck, group: "Continuity & reporting" },
        { href: "/reports/monthly", label: "Monthly Roll-Up", icon: CalendarRange, group: "Continuity & reporting" },
      ],
    })
    sections.push({
      id: "sites",
      title: "Sites",
      icon: Store,
      href: "/sites",
      description: "Every site's performance and the weekly site check.",
      items: [
        { href: "/sites", label: "All sites", icon: Store },
        { href: "/data-entry", label: "Weekly site check", icon: ClipboardEdit },
      ],
    })
  } else if (siteCheckHref) {
    sections.push({
      id: "sites",
      title: "Weekly site check",
      shortTitle: "Site check",
      icon: ClipboardEdit,
      href: siteCheckHref,
      description: "Check and confirm your site's figures for the week.",
      items: [{ href: siteCheckHref, label: "Weekly site check", icon: ClipboardEdit }],
    })
  }

  if (dashboard) {
    const luke = AREA_LEADER_GROUPS[0].leader
    const ravi = AREA_LEADER_GROUPS[1].leader
    const mario = AREA_LEADER_GROUPS[2].leader
    const martin = AREA_LEADER_GROUPS[3].leader
    sections.push({
      id: "functions",
      title: "Functional areas",
      shortTitle: "Areas",
      icon: LayoutGrid,
      href: "/functions",
      description: "Each business function, grouped under the leader who owns it.",
      items: [
        { href: "/functions", label: "All areas", icon: LayoutGrid },
        { href: "/functions/HR", label: "People & HR", icon: Users, group: luke },
        { href: "/reports/workforce", label: "Workforce Plan", icon: UserPlus, group: luke },
        { href: "/recruitment", label: "Recruitment Funnel", icon: UserSearch, group: luke },
        { href: "/jobs", label: "Jobs Board", icon: Megaphone, group: luke },
        { href: "/openings", label: "Open Roles", icon: Megaphone, group: luke },
        { href: "/functions/Training", label: "Training", icon: GraduationCap, group: ravi },
        { href: "/learning/plans", label: "Learning Plans", icon: ClipboardCheck, group: ravi },
        { href: "/learning/courses", label: "Course Catalogue", icon: FileText, group: ravi },
        { href: "/training-funnel", label: "Training Funnel", icon: CalendarRange, group: ravi },
        { href: "/functions/Capacity", label: "Capacity", icon: Armchair, group: mario },
        { href: "/functions/RTB", label: "Revenue to Business (RTB)", icon: Banknote, group: mario },
        { href: "/functions/Subletting", label: "Subletting", icon: Building2, group: mario },
        { href: "/functions/Marketing", label: "Marketing", icon: Megaphone, group: mario },
        { href: "/functions/Strategy", label: "Expansion — actions & risks", icon: Compass, group: martin },
      ],
    })
    sections.push({
      id: "governance",
      title: "Governance",
      icon: ShieldAlert,
      href: "/governance",
      description: "Actions & risks, decisions, roles and the review cadence.",
      items: [{ href: "/governance", label: "Governance", icon: ShieldAlert }],
    })
  }

  if (canSeeAutomationHub({ id: "", email: user.email, isCompany: !!user.isCompany, canViewDashboard: !!user.canViewDashboard, isOwner: !!user.isOwner, isHrLead: !!user.isHrLead })) {
    sections.push({
      id: "automation",
      title: "Automation",
      shortTitle: "Auto",
      icon: Workflow,
      href: "/automation",
      description: "Payslip intake, weekly close, evidence packs, rule watch and daily exceptions.",
      items: [
        { href: "/automation", label: "Automation hub", icon: Workflow },
        { href: "/automation/exceptions", label: "Daily exceptions", icon: ShieldAlert },
        { href: "/automation/intake", label: "Payslip intake", icon: Inbox },
        { href: "/automation/week-close", label: "Weekly close", icon: CalendarCheck },
        { href: "/automation/evidence", label: "HMRC evidence pack", icon: FileText },
        { href: "/automation/rules", label: "Rule watch", icon: Banknote },
        { href: "/automation/access-review", label: "Access review", icon: Users },
        { href: "/automation/cadence", label: "Cadence proof", icon: CalendarRange },
        { href: "/automation/changes", label: "Change control", icon: ClipboardCheck },
        { href: "/automation/site-photos", label: "Site photos", icon: Store },
        { href: "/automation/people", label: "People rhythm", icon: UserSearch },
        { href: "/automation/customers", label: "Customer loop", icon: Megaphone },
        { href: "/people-system", label: "People system (preview)", icon: Users },
      ],
    })
  }

  const feedViewer = { id: "", email: user.email, isCompany: !!user.isCompany, canViewDashboard: !!user.canViewDashboard, isOwner: !!user.isOwner, isHrLead: !!user.isHrLead }
  if (canSeeFeeds(feedViewer)) {
    sections.push({
      id: "feeds",
      title: "Data feeds",
      shortTitle: "Feeds",
      icon: LayoutGrid,
      href: "/feeds",
      description: "Live KPIs from source systems and app records, with freshness and the records behind each number.",
      items: [
        ...(user.canViewDashboard ? [{ href: "/leadership/weekly", label: "Weekly leadership view", icon: LayoutGrid }] : []),
        ...(user.canViewDashboard ? [{ href: "/muse", label: "Muse analysis (preview)", icon: LayoutGrid }] : []),
        { href: "/feeds", label: "Feed KPIs", icon: LayoutGrid },
        { href: "/feeds/sources", label: "Feed sources", icon: Inbox },
        ...(canSeeFeedHealth(feedViewer) ? [{ href: "/feeds/queue", label: "Queue health", icon: ShieldAlert }] : []),
      ],
    })
  }

  const raidViewer = { ...feedViewer, siteManagerSiteIds: user.siteManagerSiteIds }
  if (canSeeRaid(raidViewer)) {
    sections.push({
      id: "raid",
      title: "RAID",
      icon: ShieldAlert,
      href: "/raid",
      description: "Risks, assumptions, issues and dependencies with owners, decisions, retests and escalation.",
      items: [
        { href: "/raid", label: "RAID register", icon: ShieldAlert },
        { href: "/raid/review", label: "RAID review cadence", icon: CalendarCheck },
        { href: "/raid/meetings", label: "Weekly RAID meeting", icon: CalendarCheck },
        { href: "/raid/new", label: "Raise a RAID item", icon: ClipboardCheck },
      ],
    })
  }

  if (isAdminUser(user)) {
    sections.push({
      id: "admin",
      title: "Admin",
      icon: Settings,
      href: "/admin",
      description: "People & access, team roster, pay and settings.",
      items: [{ href: "/admin", label: "Admin", icon: Settings }],
    })
  }

  return sections
}

/** Path part of an href (drops any #hash). */
function hrefPath(href: string): string {
  return href.split("#")[0] || "/"
}

/** The single nav href that best matches the current path (longest prefix on a
 *  segment boundary), so only one item is ever highlighted. */
export function findActiveHref(sections: NavSection[], pathname: string): string | null {
  let best: string | null = null
  let bestLen = -1
  for (const section of sections) {
    for (const item of section.items) {
      const p = hrefPath(item.href)
      const matches =
        p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`)
      if (matches && p.length > bestLen) {
        best = item.href
        bestLen = p.length
      }
    }
  }
  return best
}
