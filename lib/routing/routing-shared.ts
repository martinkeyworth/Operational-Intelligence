// Stage 12 — the ONE routing policy for "My actions", badge counts, digests and
// oversight views. Pure and client-safe; every screen calls these functions so
// no surface carries its own copy of "who owns this".
//
// Core rule: VISIBILITY IS NOT ASSIGNMENT. Being able to see everything (CEO,
// HR, ops oversight) never puts someone else's item in your personal list,
// badge or digest. Only an item's routed owner (or a fired escalation) does.

export type Person = { userId: string; email: string; name: string }

export type RoutingDirectory = {
  ceo: Person | null
  coo: Person | null
  hr: Person | null
  training: Person | null
  marketing: Person | null
  /** siteId -> the named site manager(s). */
  siteManagers: Record<number, Person[]>
  siteNames: Record<number, string>
}

export type RoutingRule =
  | "training"
  | "site-confirmation"
  | "takings"
  | "takings-self"
  | "subletting"
  | "hr"
  | "marketing"
  | "holiday"
  | "absence-reason"
  | "payslip-individual"
  | "payslip-manager"
  | "item-owner"
  | "area-owner"
  | "escalation"
  | "strategy"
  | "unrouted"

export type RoutedCategory =
  | "Training"
  | "Site confirmation"
  | "Takings"
  | "Subletting"
  | "HR"
  | "Marketing"
  | "Holiday"
  | "Payslip"
  | "Action"
  | "Exception"

export type RoutedItem = {
  /** Stable id of the underlying item + confirmer side; used for dedupe. */
  key: string
  category: RoutedCategory
  title: string
  detail: string
  href: string | null
  siteId: number | null
  ownerUserIds: string[]
  ownerLabel: string
  rule: RoutingRule
  reason: string
  unrouted: boolean
  escalated: boolean
  overdue: boolean
  /** Capacity the owner acts in, when one person holds two roles (e.g. "As barber" / "As site manager"). */
  roleLabel?: string
}

/** The only rules allowed to put an item in the CEO's personal list. */
export const CEO_ALLOWED_RULES: readonly RoutingRule[] = [
  "payslip-individual",
  "payslip-manager",
  "escalation",
  "strategy",
  "holiday",
] as const

export const UNROUTED_QUEUE_LABEL = "Unrouted queue (Cosmin, ops)"

const label = (people: Person[]) => people.map((p) => p.name).join(" / ") || "Nobody"

type Base = Omit<RoutedItem, "ownerUserIds" | "ownerLabel" | "rule" | "reason" | "unrouted">

/** Missing manager / unknown site / unmapped category -> Cosmin's unrouted queue. Never Martin, never HR. */
export function unrouted(base: Base, dir: RoutingDirectory, why: string): RoutedItem {
  return {
    ...base,
    ownerUserIds: dir.coo ? [dir.coo.userId] : [],
    ownerLabel: UNROUTED_QUEUE_LABEL,
    rule: "unrouted",
    reason: why,
    unrouted: true,
  }
}

function to(base: Base, people: (Person | null)[], rule: RoutingRule, reason: string, dir: RoutingDirectory, missing: string): RoutedItem {
  const owners = people.filter((p): p is Person => !!p)
  if (!owners.length) return unrouted(base, dir, missing)
  return { ...base, ownerUserIds: [...new Set(owners.map((p) => p.userId))], ownerLabel: label(owners), rule, reason, unrouted: false }
}

// --- 1. Weekly inputs (submission board) --------------------------------------

export type SubmissionInput = { key: string; label: string; detail: string; href: string | null }

const siteIdFromKey = (key: string) => {
  const n = Number(key.split("-").pop())
  return Number.isInteger(n) && n > 0 ? n : null
}

/**
 * Each outstanding weekly input goes to the owner of that input area — never a
 * blanket "review weekly inputs" for the CEO.
 */
export function routeSubmission(s: SubmissionInput, dir: RoutingDirectory): RoutedItem {
  const siteId = s.key.startsWith("kpi-") ? null : siteIdFromKey(s.key)
  const base = (category: RoutedCategory): Base => ({
    key: `submission:${s.key}`, category, title: s.label, detail: s.detail, href: s.href,
    siteId, escalated: false, overdue: false,
  })
  const managers = siteId != null ? dir.siteManagers[siteId] ?? [] : []
  const siteName = siteId != null ? dir.siteNames[siteId] : undefined
  const noSite = siteId == null || !siteName
    ? `Unknown site in "${s.key}"`
    : `No site manager named for ${siteName}`

  if (s.key === "kpi-Training" || s.key.startsWith("training-"))
    return to(base("Training"), [dir.training], "training", "Training inputs are owned by the Training lead (Ravi)", dir, "No Training lead on record")
  if (s.key === "kpi-HR")
    return to(base("HR"), [dir.hr], "hr", "HR KPIs are owned by the HR lead (Luke)", dir, "No HR lead on record")
  if (s.key === "kpi-Marketing")
    return to(base("Marketing"), [dir.marketing], "marketing", "Marketing/customer inputs are owned by Mario", dir, "No Marketing lead on record")
  if (s.key.startsWith("confirm-"))
    return to(base("Site confirmation"), managers, "site-confirmation", `Site manager for ${siteName ?? "the site"} confirms the week; Cosmin is oversight only`, dir, noSite)
  if (s.key.startsWith("takings-"))
    return to(base("Takings"), managers, "takings", `Barbers enter their own takings on Today; the site manager for ${siteName ?? "the site"} chases and confirms`, dir, noSite)
  if (s.key.startsWith("sublet-"))
    return to(base("Subletting"), managers, "subletting", `Site manager for ${siteName ?? "the site"} enters subletting income`, dir, noSite)
  return unrouted(base("Action"), dir, `Unmapped weekly input "${s.key}"`)
}

// --- 2. Holidays ---------------------------------------------------------------

export type HolidayInput = {
  id: number
  barberName: string
  barberUserId: string | null
  managerUserId: string | null
  managerName: string | null
  startDate: string
  endDate: string
  days: number
  managerActive?: boolean
}

/** The person's actual manager approves. HR (Luke) and ops (Cosmin) are oversight only. */
export function routeHoliday(h: HolidayInput, dir: RoutingDirectory): RoutedItem {
  const base: Base = {
    key: `holiday:${h.id}`, category: "Holiday",
    title: `Approve holiday: ${h.barberName}`,
    detail: `${h.startDate} to ${h.endDate} (${h.days}d)`,
    href: "/approvals", siteId: null, escalated: false, overdue: false,
  }
  if (!h.managerUserId) return unrouted(base, dir, `No manager on record for ${h.barberName}`)
  if (h.managerActive === false) return unrouted(base, dir, `${h.barberName}'s manager is no longer active`)
  if (h.managerUserId === h.barberUserId) return unrouted(base, dir, `${h.barberName} is recorded as their own manager`)
  return {
    ...base,
    ownerUserIds: [h.managerUserId],
    ownerLabel: h.managerName ?? "Manager",
    rule: "holiday",
    reason: `${h.barberName}'s manager approves (HR Luke + ops Cosmin oversee)`,
    unrouted: false,
  }
}

// --- 2b. Absence reason (rota-driven holiday deduction) -------------------------

export type AbsenceReasonInput = {
  barberId: number
  barberName: string
  barberUserId: string | null
  managerUserId: string | null
  managerName: string | null
  managerActive?: boolean
  date: string
  rosteredHours: number
  /** Ledger outcome: awaiting-confirmation, blocked-insufficient or invalid-reason. */
  outcome: string
}

/**
 * The person's manager confirms why a rostered day was missed before any
 * holiday deduction. Never the CEO: if the CEO is the recorded manager it goes
 * to the HR lead (Luke); no manager -> Cosmin's unrouted queue.
 */
export function routeAbsenceReason(a: AbsenceReasonInput, dir: RoutingDirectory): RoutedItem {
  const blocked = a.outcome === "blocked-insufficient"
  const base: Base = {
    key: `absence-reason:${a.barberId}:${a.date}`,
    category: "Holiday",
    title: blocked ? `Holiday deduction blocked: ${a.barberName}` : `Confirm reason for day off: ${a.barberName}`,
    detail: `${a.date} · rostered ${Math.round(a.rosteredHours * 100) / 100}h${blocked ? " · not enough accrued holiday" : " · nothing deducted until confirmed"}`,
    href: `/admin/holiday#holiday-${a.barberId}`,
    siteId: null, escalated: false, overdue: false,
  }
  const ceoId = dir.ceo?.userId
  if (!a.managerUserId) return unrouted(base, dir, `No manager on record for ${a.barberName}`)
  if (a.managerActive === false) return unrouted(base, dir, `${a.barberName}'s manager is no longer active`)
  if (a.managerUserId === a.barberUserId) return unrouted(base, dir, `${a.barberName} is recorded as their own manager`)
  if (a.managerUserId === ceoId)
    return to(base, [dir.hr], "absence-reason", `${a.barberName}'s manager is the CEO, so the HR lead (Luke) confirms`, dir, "No HR lead on record")
  return {
    ...base,
    ownerUserIds: [a.managerUserId],
    ownerLabel: a.managerName ?? "Manager",
    rule: "absence-reason",
    reason: `${a.barberName}'s manager confirms the reason (HR Luke + ops Cosmin oversee)`,
    unrouted: false,
  }
}

// --- 3. Payslips ---------------------------------------------------------------

export type PayslipTaskInput = {
  key: string
  side: "individual" | "manager"
  payslipId: number
  title: string
  detail: string
  href: string
  confirmerUserId: string
}

/**
 * Payslip tasks are already period-correct per confirmer (Stage 8/10 routes:
 * manager IN FORCE at period end; individual "unable" is never substituted by
 * the manager). Routing just records the rule.
 */
export function routePayslipTask(t: PayslipTaskInput): RoutedItem {
  return {
    key: `payslip:${t.payslipId}:${t.side}`,
    category: "Payslip",
    title: t.title,
    detail: t.detail,
    href: t.href,
    siteId: null,
    ownerUserIds: [t.confirmerUserId],
    ownerLabel: t.side === "individual" ? "The individual" : "Manager in force for the period",
    rule: t.side === "individual" ? "payslip-individual" : "payslip-manager",
    reason: t.side === "individual" ? "You confirm receipt of your own payslip" : "You were their manager for this pay period",
    unrouted: false,
    escalated: false,
    overdue: false,
  }
}

// --- 3b. Dual role (barber + site manager) -------------------------------------

export type DualRoleInput = {
  userId: string
  personName: string
  siteId: number
  siteName: string
  weekEnding: string
  isBarberAtSite: boolean
  isSiteManagerOf: boolean
  barberConfirmed: boolean
  managerConfirmed: boolean
}

/**
 * One action per capacity, with distinct keys so dedupe never collapses the
 * barber-side and manager-side confirmations into one. Both are required.
 */
export function routeRoleConfirmations(i: DualRoleInput): RoutedItem[] {
  const out: RoutedItem[] = []
  const common = { siteId: i.siteId, ownerUserIds: [i.userId], ownerLabel: i.personName, unrouted: false, escalated: false, overdue: false }
  if (i.isBarberAtSite && i.isSiteManagerOf && !i.barberConfirmed)
    out.push({
      ...common,
      key: `role-confirm:${i.siteId}:${i.weekEnding}:${i.userId}:barber`,
      category: "Takings",
      title: `Confirm your own payment: ${i.siteName}`,
      detail: `W/E ${i.weekEnding} · barber capacity (separate from your manager confirmation)`,
      href: "/today",
      rule: "takings",
      reason: "You're a barber here: confirm your own payment in your individual capacity",
      roleLabel: "As barber",
    })
  if (i.isBarberAtSite && i.isSiteManagerOf && !i.managerConfirmed)
    out.push({
      ...common,
      key: `role-confirm:${i.siteId}:${i.weekEnding}:${i.userId}:site-manager`,
      category: "Site confirmation",
      title: `Confirm site week: ${i.siteName}`,
      detail: `W/E ${i.weekEnding} · site manager capacity · attestation required`,
      href: `/my-site/${i.siteId}`,
      rule: "site-confirmation",
      reason: "You're also the site manager: confirm the week in your manager capacity",
      roleLabel: "As site manager",
    })
  return out
}

// --- 4. RAID / legacy actions / feed + automation exceptions -------------------

export type AreaKey = "HR" | "Training" | "Marketing" | "Strategy" | "Ops" | string

export type AreaItemInput = {
  key: string
  category: RoutedCategory
  title: string
  detail: string
  href: string | null
  siteId: number | null
  area: AreaKey
  ownerUserId: string | null
  ownerName: string | null
  /** 0 = not escalated, 1 = escalated once (-> Cosmin), 2 = escalated past COO (-> Martin). */
  escalationLevel: 0 | 1 | 2
  overdue: boolean
  /** A decision explicitly assigned to the CEO (strategy). */
  ceoDecision?: boolean
}

export function areaOwner(area: AreaKey, dir: RoutingDirectory): Person | null {
  switch (area) {
    case "HR":
      return dir.hr
    case "Training":
      return dir.training
    case "Marketing":
    case "CustomerExperience":
    case "RTB":
      return dir.marketing
    case "Strategy":
      return dir.ceo
    default:
      return dir.coo
  }
}

/**
 * Item/feed owner first. Escalation owner -> Cosmin -> Martin only when the
 * escalation actually fired. An unowned item goes to its area owner (never to
 * "everyone who can see it").
 */
export function routeAreaItem(i: AreaItemInput, dir: RoutingDirectory): RoutedItem[] {
  const base: Base = {
    key: i.key, category: i.category, title: i.title, detail: i.detail, href: i.href,
    siteId: i.siteId, escalated: i.escalationLevel > 0, overdue: i.overdue,
  }
  if (i.ceoDecision) {
    return [to(base, [dir.ceo], "strategy", "Strategy decision assigned to the CEO", dir, "No CEO on record")]
  }
  const out: RoutedItem[] = []
  if (i.ownerUserId) {
    out.push({ ...base, ownerUserIds: [i.ownerUserId], ownerLabel: i.ownerName ?? "Owner", rule: "item-owner", reason: "You own this item", unrouted: false })
  } else {
    const owner = areaOwner(i.area, dir)
    const strategy = i.area === "Strategy"
    out.push(
      to(base, [owner], strategy ? "strategy" : "area-owner",
        strategy ? "Unowned strategy item goes to the CEO" : `Unowned ${i.area} item goes to the area owner`,
        dir, `No owner and no area owner for "${i.area}"`),
    )
  }
  if (i.escalationLevel >= 1) {
    const target = i.escalationLevel >= 2 || out[0]?.ownerUserIds.includes(dir.coo?.userId ?? "") ? dir.ceo : dir.coo
    if (target && !out.some((r) => r.ownerUserIds.includes(target.userId))) {
      out.push({
        ...base,
        key: `${i.key}:escalation`,
        ownerUserIds: [target.userId],
        ownerLabel: target.name,
        rule: "escalation",
        reason: target === dir.ceo ? "Escalated past the COO to the CEO" : "Escalated to ops (Cosmin)",
        unrouted: false,
      })
    }
  }
  return out
}

// --- 5. Dedupe + personal vs oversight ----------------------------------------

/** One underlying item -> one action per required confirmer, however many screens load it. */
export function dedupe(items: RoutedItem[]): RoutedItem[] {
  const byKey = new Map<string, RoutedItem>()
  for (const it of items) {
    const prev = byKey.get(it.key)
    if (!prev) byKey.set(it.key, { ...it, ownerUserIds: [...it.ownerUserIds] })
    else prev.ownerUserIds = [...new Set([...prev.ownerUserIds, ...it.ownerUserIds])]
  }
  return [...byKey.values()]
}

/**
 * The viewer's personal list: only items routed to them. For the CEO an extra
 * guard drops anything not in CEO_ALLOWED_RULES, so a future mis-route can never
 * silently refill his list.
 */
export function personalFor(viewerUserId: string, items: RoutedItem[], dir: RoutingDirectory): RoutedItem[] {
  const isCeo = dir.ceo?.userId === viewerUserId
  return dedupe(items).filter(
    (i) => i.ownerUserIds.includes(viewerUserId) && (!isCeo || CEO_ALLOWED_RULES.includes(i.rule)),
  )
}

/** Personal badge / digest count. Oversight never adds to it. */
export const personalCount = (viewerUserId: string, items: RoutedItem[], dir: RoutingDirectory) =>
  personalFor(viewerUserId, items, dir).length

export type OversightFilter = { ownerUserId?: string; category?: RoutedCategory; siteId?: number; only?: "overdue" | "escalated" | "unrouted" }

/** All-actions oversight list (labelled as such in the UI; never counted personally). */
export function oversight(items: RoutedItem[], f: OversightFilter = {}): RoutedItem[] {
  return dedupe(items).filter(
    (i) =>
      (!f.ownerUserId || i.ownerUserIds.includes(f.ownerUserId)) &&
      (!f.category || i.category === f.category) &&
      (f.siteId == null || i.siteId === f.siteId) &&
      (f.only !== "overdue" || i.overdue) &&
      (f.only !== "escalated" || i.escalated) &&
      (f.only !== "unrouted" || i.unrouted),
  )
}

export function oversightCounts(items: RoutedItem[]) {
  const all = dedupe(items)
  return {
    total: all.length,
    overdue: all.filter((i) => i.overdue).length,
    escalated: all.filter((i) => i.escalated).length,
    unrouted: all.filter((i) => i.unrouted).length,
  }
}

/** Per-owner counts for reports (an item shared by two managers counts once for each). */
export function countsByOwner(items: RoutedItem[], people: Person[]): Record<string, number> {
  const name = new Map(people.map((p) => [p.userId, p.name]))
  const out: Record<string, number> = {}
  for (const i of dedupe(items)) {
    const owners = i.unrouted ? [UNROUTED_QUEUE_LABEL] : i.ownerUserIds.map((id) => name.get(id) ?? id)
    for (const o of owners) out[o] = (out[o] ?? 0) + 1
  }
  return out
}

// --- 6. Site manager names -> people ------------------------------------------

/** "Cosmin / Mario" -> both people. Same token rule as access.ts getNamedManagerSiteIds. */
export function matchManagerName(managerName: string | null, people: Person[]): Person[] {
  const tokens = (managerName ?? "")
    .toLowerCase()
    .split(/[/,&]|\band\b/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (!tokens.length) return []
  return people.filter((p) => {
    const full = p.name.toLowerCase().trim()
    const first = full.split(/\s+/)[0] ?? full
    return tokens.some((t) => full.includes(t) || (first.length > 1 && t.split(/\s+/)[0] === first))
  })
}
