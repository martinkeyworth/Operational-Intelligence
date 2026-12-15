// Canonical functional areas for the LTZ governance model. Actions, KPIs and
// risks are tagged by functionArea; these definitions drive the functional-area
// reporting pages (overview + per-area detail).

export type FunctionAreaDef = {
  // Stable key used in URLs and matched against actions.functionArea.
  key: string
  label: string
  // Other functionArea values that should roll up into this area.
  aliases: string[]
  description: string
  ownerRole: string
  // Single named accountable owner (display + escalation routing). Distinct
  // from user.lead_areas, which only grants input rights.
  accountable: { name: string; title: string; email: string }
  // lucide-react icon name, resolved in the client component.
  icon: string
}

export const FUNCTION_AREAS: FunctionAreaDef[] = [
  {
    key: "Capacity",
    label: "Capacity & Utilisation",
    aliases: ["Capacity", "Chairs", "Utilisation"],
    description:
      "Chair occupancy across barbershops — keeping every chair filled and reallocating or recruiting where seats sit empty.",
    ownerRole: "Operations",
    accountable: { name: "Cosmin Șustăr", title: "COO", email: "cosmin@lessthanzerobarbers.com" },
    icon: "Armchair",
  },
  {
    key: "RTB",
    label: "Revenue To Business",
    aliases: ["RTB", "Revenue To Business"],
    description:
      "Rent returned to the business per barber against the £/barber assumption. Flags sites returning below the expected contribution.",
    ownerRole: "Finance / Operations",
    accountable: { name: "Mario Karaj", title: "Brand & Operations", email: "mario@lessthanzerobarbers.com" },
    icon: "Banknote",
  },
  {
    key: "Subletting",
    label: "Subletting",
    aliases: ["Subletting", "Sublet"],
    description:
      "Weekly chair/room rent income per site against target. Below-target weeks raise a quarterly review.",
    ownerRole: "Operations",
    accountable: { name: "Cosmin Șustăr", title: "COO", email: "cosmin@lessthanzerobarbers.com" },
    icon: "Building2",
  },
  {
    key: "Training",
    label: "Training & Academy",
    aliases: ["Training", "Academy"],
    description:
      "Academy throughput — private learners and apprentices against weekly capacity across training sites.",
    ownerRole: "Training Lead",
    accountable: { name: "Ravi Bhachoo", title: "CTO", email: "ravi@lessthanzerobarbers.com" },
    icon: "GraduationCap",
  },
  {
    key: "HR",
    label: "People & HR",
    aliases: ["HR", "People", "Recruitment"],
    description:
      "Recruitment, retention, onboarding and people compliance across the group.",
    ownerRole: "HR Lead",
    accountable: { name: "Luke Dilly", title: "CPO", email: "luke@lessthanzerobarbers.com" },
    icon: "Users",
  },
  {
    key: "Marketing",
    label: "Marketing & Social",
    aliases: ["Marketing", "Social Media", "Social", "Brand"],
    description:
      "Brand, social media reach and marketing-driven demand generation across all sites.",
    ownerRole: "Social Media",
    accountable: { name: "Mario Karaj", title: "Brand & Operations", email: "mario@lessthanzerobarbers.com" },
    icon: "Megaphone",
  },
  {
    key: "Strategy",
    label: "Expansion Strategy",
    aliases: ["Strategy", "Expansion", "Expansion Strategy"],
    description:
      "The 5x5 expansion strategy — market analysis, growth, partnerships, financial oversight and the director-level milestones behind the 2025–2030 plan.",
    ownerRole: "Director / COO",
    accountable: { name: "Martin Wallis-Keyworth", title: "CEO", email: "martin@lessthanzerobarbers.com" },
    icon: "Compass",
  },
]

// Areas scored from their action register only (no operational data feed and no
// weekly KPI catalogue). These still roll up into the business scorecard via
// their open-action RAG. Everything not listed here is either operational
// (Capacity/RTB/Subletting/Training) or manual-KPI (HR/Marketing).
export const ACTIONS_SCORED_AREAS = ["Strategy"] as const

export function findFunctionArea(key: string): FunctionAreaDef | undefined {
  const lower = key.toLowerCase()
  return FUNCTION_AREAS.find(
    (a) =>
      a.key.toLowerCase() === lower ||
      a.aliases.some((al) => al.toLowerCase() === lower),
  )
}

/** Map any raw action.functionArea string onto a canonical area key. */
export function canonicalAreaKey(raw: string): string {
  return findFunctionArea(raw)?.key ?? raw
}

/** The single accountable owner for a raw or canonical area string. */
export function accountableFor(raw: string): FunctionAreaDef["accountable"] | null {
  return findFunctionArea(raw)?.accountable ?? null
}
