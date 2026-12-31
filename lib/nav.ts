// Client-safe navigation model. The front screen (/start) tiles and the
// AppShell navigation are both built from this one file so they always show
// the same destinations for the same person. Visibility uses the existing
// access flags only — page-level guards remain the real authorisation.

import {
  Camera,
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
import { MY_HOLIDAYS_HREF, MY_HOLIDAYS_LABEL, hasMyHolidays } from "./my-holidays-shared"
import { canSeeAutomationHub } from "./ownership-shared"
import {
  CONTENT_QUEUE_HREF,
  CONTENT_QUEUE_LABEL,
  CONTENT_UPLOAD_HREF,
  CONTENT_UPLOAD_LABEL,
  canViewContentQueue,
} from "./content-upload-shared"
import { canSeeFeedHealth, canSeeFeeds } from "./feeds/access-shared"
import { canSeeRaid } from "./raid/raid-shared"
import { canConfirmAreaWeek } from "./lead-routing-shared"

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
  { leader: "Mario · Brand & Operations", areas: ["RTB", "Marketing"] },
  { leader: "Cosmin · COO", areas: ["Capacity", "Subletting", "Strategy"] },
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

  sections.push({
    id: "hubs",
    title: "Start here",
    shortTitle: "Start",
    icon: UserRound,
    href: "/me",
    description: "Everything waiting for you, and this week's submissions at a glance.",
    items: [
      { href: "/me", label: "Me", icon: UserRound },
      { href: "/this-week", label: "This week", icon: CalendarCheck },
      ...(hasMyHolidays(user) ? [{ href: MY_HOLIDAYS_HREF, label: MY_HOLIDAYS_LABEL, icon: Plane }] : []),
      { href: CONTENT_UPLOAD_HREF, label: CONTENT_UPLOAD_LABEL, icon: Camera },
      ...(canViewContentQueue(user.email) ? [{ href: CONTENT_QUEUE_HREF, label: CONTENT_QUEUE_LABEL, icon: Camera }] : []),
    ],
  })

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
  // It now lives under People.
  const seesRota = canSeeApprenticeRota({
    id: "",
    email: user.email,
    isCompany: Boolean(user.isCompany),
    isOwner: Boolean(user.isOwner),
    isHrLead: Boolean(user.isHrLead),
    canViewDashboard: Boolean(user.canViewDashboard),
    managedSiteIds: user.managedSiteIds,
    siteManagerSiteIds: user.siteManagerSiteIds,
  })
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

  // People: one directory and one record per person. Staff reach their own
  // record from My development, so the section is for people who see others.
  if (dashboard || user.isOwner || user.isHrLead || user.managesTeam || seesRota) {
    const peopleItems: NavItem[] = [{ href: "/people", label: "Directory", icon: Users }]
    if (seesRota) peopleItems.push({ href: "/people/rota", label: "Rota by site", icon: CalendarClock })
    sections.push({
      id: "people",
      title: "People",
      icon: Users,
      href: "/people",
      description: "Everyone you can see, and each person's full record: rota, hours, pay, holiday, development.",
      items: peopleItems,
    })
  }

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
        { href: MY_HOLIDAYS_HREF, label: MY_HOLIDAYS_LABEL, icon: Plane },
        { href: "/my-sickness", label: "My sickness", icon: CalendarDays },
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
      id: "site-check",
      title: "Weekly site check",
      shortTitle: "Site check",
      icon: ClipboardEdit,
      href: siteCheckHref,
      description: "Check and confirm your site's figures for the week.",
      items: [{ href: siteCheckHref, label: "Confirm this week's figures", icon: ClipboardEdit }],
    })
  }

  if (dashboard) {
    const luke = AREA_LEADER_GROUPS[0].leader
    const ravi = AREA_LEADER_GROUPS[1].leader
    const mario = AREA_LEADER_GROUPS[2].leader
    const cosmin = AREA_LEADER_GROUPS[3].leader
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
        { href: "/recruitment/pipeline", label: "Barber contact pipeline", icon: UserSearch, group: luke },
        { href: "/recruitment/loopback", label: "Pipeline reporting (preview)", icon: UserSearch, group: luke },
        { href: "/jobs", label: "Jobs Board", icon: Megaphone, group: luke },
        { href: "/openings", label: "Open Roles", icon: Megaphone, group: luke },
        { href: "/functions/Training", label: "Training", icon: GraduationCap, group: ravi },
        { href: "/learning/plans", label: "Learning Plans", icon: ClipboardCheck, group: ravi },
        { href: "/learning/cpd-chase-preview", label: "CPD chase preview", icon: ClipboardCheck, group: ravi },
        { href: "/learning/courses", label: "Course Catalogue", icon: FileText, group: ravi },
        { href: "/training-funnel", label: "Training Funnel", icon: CalendarRange, group: ravi },
        { href: "/functions/RTB", label: "Revenue to Business (RTB)", icon: Banknote, group: mario },
        { href: "/functions/Marketing", label: "Marketing", icon: Megaphone, group: mario },
        { href: "/functions/Capacity", label: "Capacity", icon: Armchair, group: cosmin },
        { href: "/functions/Subletting", label: "Subletting", icon: Building2, group: cosmin },
        { href: "/functions/Strategy", label: "Expansion — actions & risks", icon: Compass, group: cosmin },
      ],
    })
    sections.push({
      id: "governance",
      title: "Governance",
      icon: ShieldAlert,
      href: "/governance",
      description: "Actions & risks, decisions, roles and the review cadence.",
      items: [
        { href: "/governance", label: "Governance", icon: ShieldAlert },
        { href: "/governance/data", label: "Data & storage", icon: ShieldAlert },
      ],
    })
  }

  // Programme: RAID, Data feeds and Automation grouped under one section.
  // Each group keeps its own visibility predicate exactly as before.
  const programmeItems: NavItem[] = []
  const feedViewer = { id: "", email: user.email, isCompany: !!user.isCompany, canViewDashboard: !!user.canViewDashboard, isOwner: !!user.isOwner, isHrLead: !!user.isHrLead }
  const raidViewer = { ...feedViewer, siteManagerSiteIds: user.siteManagerSiteIds }

  if (canSeeRaid(raidViewer)) {
    programmeItems.push(
      { href: "/raid", label: "RAID register", icon: ShieldAlert, group: "RAID" },
      { href: "/raid/review", label: "RAID review cadence", icon: CalendarCheck, group: "RAID" },
      { href: "/raid/meetings", label: "Weekly RAID meeting", icon: CalendarCheck, group: "RAID" },
      ...(user.canViewDashboard ? [{ href: "/leaders-meeting", label: "Leaders meeting", icon: CalendarCheck, group: "RAID" }] : []),
      { href: "/raid/new", label: "Raise a RAID item", icon: ClipboardCheck, group: "RAID" },
    )
  }

  if (canSeeFeeds(feedViewer)) {
    programmeItems.push(
      ...(user.canViewDashboard ? [{ href: "/leadership/weekly", label: "Weekly leadership view", icon: LayoutGrid, group: "Data feeds" }] : []),
      ...(user.canViewDashboard ? [{ href: "/muse", label: "Muse analysis (preview)", icon: LayoutGrid, group: "Data feeds" }] : []),
      ...(user.canViewDashboard ? [{ href: "/decisions", label: "Decision queue (preview)", icon: ClipboardCheck, group: "Data feeds" }] : []),
      { href: "/feeds", label: "Feed KPIs", icon: LayoutGrid, group: "Data feeds" },
      { href: "/feeds/sources", label: "Feed sources", icon: Inbox, group: "Data feeds" },
      ...(canSeeFeedHealth(feedViewer) ? [{ href: "/feeds/queue", label: "Queue health", icon: ShieldAlert, group: "Data feeds" }] : []),
    )
  }

  if (user.canViewDashboard || canConfirmAreaWeek({ email: user.email ?? "", isOwner: !!user.isOwner }, "Marketing")) {
    programmeItems.push({ href: "/social", label: "Social and brands", icon: LayoutGrid, group: "Data feeds" })
  }

  if (user.canViewDashboard || user.isOwner || user.isHrLead) {
    programmeItems.push({ href: "/booksy-import", label: "Booksy weekly import", icon: Inbox, group: "Data feeds" })
  }

  if (canSeeAutomationHub(feedViewer)) {
    const g = "Automation"
    programmeItems.push(
      { href: "/automation", label: "Automation hub", icon: Workflow, group: g },
      { href: "/automation/exceptions", label: "Daily exceptions", icon: ShieldAlert, group: g },
      { href: "/automation/intake", label: "Payslip intake", icon: Inbox, group: g },
      { href: "/automation/week-close", label: "Weekly close", icon: CalendarCheck, group: g },
      { href: "/automation/evidence", label: "HMRC evidence pack", icon: FileText, group: g },
      { href: "/automation/rules", label: "Rule watch", icon: Banknote, group: g },
      { href: "/automation/access-review", label: "Access review", icon: Users, group: g },
      { href: "/automation/cadence", label: "Cadence proof", icon: CalendarRange, group: g },
      { href: "/automation/changes", label: "Change control", icon: ClipboardCheck, group: g },
      { href: "/automation/site-photos", label: "Site photos", icon: Store, group: g },
      { href: "/automation/people", label: "People rhythm", icon: UserSearch, group: g },
      { href: "/automation/customers", label: "Customer loop", icon: Megaphone, group: g },
    )
  }

  if (programmeItems.length > 0) {
    sections.push({
      id: "programme",
      title: "Programme",
      shortTitle: "Programme",
      icon: Workflow,
      href: programmeItems[0].href,
      description: "RAID, data feeds and automation — the programme machinery behind the weekly cycle.",
      items: programmeItems,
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
