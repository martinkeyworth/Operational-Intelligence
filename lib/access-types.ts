// Client-safe access types and constants (no server-only imports).

export type Capabilities = {
  canViewDashboard: boolean
  isBarber: boolean
  isTrainingLead: boolean
  isHrLead: boolean
  isSocialMedia: boolean
}

export type AccessUser = {
  id: string
  name: string
  email: string
  isCompany: boolean
  isOwner: boolean
  // Functional-area keys this user leads (e.g. ["Capacity","RTB"]).
  leadAreas: string[]
  // Site ids a non-dashboard user manages (own workplace + named manager).
  // Only populated for non-dashboard users; dashboard users manage all sites.
  managedSiteIds?: number[]
  // Navigation-only: sites this non-dashboard user is named as manager of.
  siteManagerSiteIds?: number[]
  // Whether this user has a linked barber record. Drives access to the personal
  // Team Area (holiday / sickness / 1-2-1 / 360 self-service), independent of
  // the `isBarber` capability flag — leadership (e.g. the CEO) can be linked for
  // holidays without being a "barber" who submits weekly takings.
  hasBarberRecord?: boolean
  // Whether this user has at least one active direct report (a barber whose
  // manager_user_id is this user). Drives the "Team 1-2-1s" (Learning Plans)
  // nav link for non-dashboard managers, who otherwise have no way to reach
  // their reports' 1-2-1s.
  managesTeam?: boolean
  // Whether this account is suspended (blocked from all access). Only surfaced
  // in the admin People list — a suspended user never resolves at runtime.
  suspended?: boolean
} & Capabilities

// All functional areas that can have a designated lead + RAID log.
export const AREA_KEYS = [
  "Capacity",
  "RTB",
  "Subletting",
  "Training",
  "HR",
  "Marketing",
  "Strategy",
] as const
export type AreaKey = (typeof AREA_KEYS)[number]

// RAID log entry types.
export const RAID_ENTRY_TYPES = ["Risk", "Assumption", "Issue", "Dependency"] as const
export type RaidEntryType = (typeof RAID_ENTRY_TYPES)[number]
export const ENTRY_TYPES = [...RAID_ENTRY_TYPES, "Action"] as const
export type EntryType = (typeof ENTRY_TYPES)[number]

export const COMPANY_DOMAIN = "lessthanzerobarbers.com"

// Owners/Directors with access to the secure Split area (set barber/business %).
export const OWNER_EMAILS = [
  "martin@lessthanzerobarbers.com",
  "cosmin@lessthanzerobarbers.com",
]

// Cosmin chairs the weekly operational meeting (risk register owner view).
export const OPS_MEETING_CHAIR_EMAIL = "cosmin@lessthanzerobarbers.com"

// The COO (Cosmin). Area leads (Marketing/HR/Training) report up to him, so
// outstanding group-KPI submissions escalate to the COO as their manager.
export const COO_EMAIL = "cosmin@lessthanzerobarbers.com"

// Martin's rule (22 Dec 2026): every escalation goes to the COO, never to the
// CEO. Use this (not OWNER_EMAILS) for any escalation / overdue / exception
// notification or routing target.
export const ESCALATION_EMAILS: readonly string[] = [COO_EMAIL]

// The CEO (Martin). He submits the weekly board narrative but is NOT a barber
// and is not expected to submit weekly takings, so he is excluded from the
// submission board's expected submitters.
export const CEO_EMAIL = "martin@lessthanzerobarbers.com"

// Senior leadership covered by the concurrent time-off rule: at most ONE of
// them may be booked off at a time (across all sites). Martin (CEO) is always
// auto-approved; Cosmin and Mario are auto-declined when it would breach.
export const LEADERSHIP_HOLIDAY_EMAILS = [
  "martin@lessthanzerobarbers.com",
  "cosmin@lessthanzerobarbers.com",
  "mario@lessthanzerobarbers.com",
]

// The five leaders who can see and edit every apprentice's rota (Martin, Dec
// 2026). Everyone else needs to manage the apprentice's own site.
export const ROTA_LEADER_EMAILS = [
  "martin@lessthanzerobarbers.com",
  "cosmin@lessthanzerobarbers.com",
  "mario@lessthanzerobarbers.com",
  "luke@lessthanzerobarbers.com",
  "ravi@lessthanzerobarbers.com",
]

export function isRotaLeaderEmail(email: string | null | undefined): boolean {
  return ROTA_LEADER_EMAILS.includes((email ?? "").toLowerCase())
}

export function isCeoEmail(email: string): boolean {
  return email.toLowerCase() === CEO_EMAIL
}

export function isLeadershipHolidayEmail(email: string): boolean {
  return LEADERSHIP_HOLIDAY_EMAILS.includes(email.toLowerCase())
}

// Martin's ruling (23 Dec 2026): the Company team is exactly these five
// leaders. Any other account — including other @lessthanzerobarbers.com
// logins such as test accounts — is External.
export const COMPANY_TEAM_EMAILS: readonly string[] = [
  "martin@lessthanzerobarbers.com",
  "cosmin@lessthanzerobarbers.com",
  "luke@lessthanzerobarbers.com",
  "mario@lessthanzerobarbers.com",
  "ravi@lessthanzerobarbers.com",
]

export function isCompanyEmail(email: string | null | undefined): boolean {
  return COMPANY_TEAM_EMAILS.includes((email ?? "").trim().toLowerCase())
}

export function isOwnerEmail(email: string): boolean {
  return OWNER_EMAILS.includes(email.toLowerCase())
}

export const CAPABILITY_LABELS: {
  key: keyof Capabilities
  label: string
  description: string
}[] = [
  {
    key: "canViewDashboard",
    label: "View Dashboard",
    description: "Access the group executive dashboard, sites, and action register.",
  },
  { key: "isBarber", label: "Barber", description: "Enter their own weekly takings." },
  {
    key: "isTrainingLead",
    label: "Training Lead",
    description: "Responsible for training KPIs and actions.",
  },
  {
    key: "isHrLead",
    label: "HR Lead",
    description: "Responsible for people/HR KPIs and actions.",
  },
  {
    key: "isSocialMedia",
    label: "Social Media",
    description: "Responsible for marketing/social KPIs and actions.",
  },
]
