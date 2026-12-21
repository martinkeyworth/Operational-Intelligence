// Stage 8 — payslip payment confirmation. Pure, client-safe rules so the
// same logic drives the UI, the server actions, My actions, Compliance and
// the tests. Nothing here touches the database.

import { EXCEPTION_LABEL } from "@/lib/confirmation-exception-shared"

export type ConfirmSide = "manager" | "individual"
export type ConfirmerBasis = "manager" | "site-manager" | "hr-fallback" | "self"

/**
 * HR fallback order when a person has no eligible line or site manager:
 * Martin (CEO) → Cosmin (COO) → Luke (HR lead). Matched by login email,
 * never by display name.
 */
export const HR_FALLBACK_EMAILS = [
  "martin@lessthanzerobarbers.com",
  "cosmin@lessthanzerobarbers.com",
  "luke@lessthanzerobarbers.com",
] as const

/** A confirmation that hasn't happened this many days after the pay date (or upload) is flagged. */
export const PAYSLIP_CONFIRM_DAYS = 7
export const CONFIRM_NOTE_MAX = 500
export const WITHDRAW_REASON_MIN = 5

export type CandidateUser = {
  id: string
  name: string
  /** Has a login that isn't suspended and isn't attached only to inactive staff records. */
  eligible: boolean
  ineligibleReason?: string
}

export type PersonFacts = {
  barberId: number
  name: string
  userId: string | null
  /** The person's own login is suspended (they can't sign in to confirm). */
  loginSuspended: boolean
  managerUserId: string | null
  siteId: number | null
  /** Top of the hierarchy: individual confirmation only. */
  noManagerRequired: boolean
}

export type ConfirmContext = {
  users: Map<string, CandidateUser>
  /** Site managers per site, in priority order (Manager-role staff first, then sites.manager_name order). */
  siteManagersBySite: Map<number, string[]>
  /** HR fallback user ids in HR_FALLBACK_EMAILS order (missing logins omitted). */
  hrFallbackUserIds: string[]
}

export type ManagerResolution =
  | { kind: "not-required"; reason: string }
  | { kind: "assigned"; userId: string; name: string; basis: Exclude<ConfirmerBasis, "self">; skipped: string[] }
  | { kind: "unable"; reason: string; skipped: string[] }

export type IndividualResolution =
  | { kind: "assigned"; userId: string; name: string }
  | { kind: "unable"; reason: string }

/** Manager-side confirmer: manager_id → site manager → HR (Martin, Cosmin, Luke) → unable. */
export function resolveManagerConfirmer(person: PersonFacts, ctx: ConfirmContext): ManagerResolution {
  if (person.noManagerRequired)
    return { kind: "not-required", reason: "Top of hierarchy — individual confirmation only" }

  const skipped: string[] = []
  const tried = new Set<string>()
  const attempt = (userId: string | null | undefined, label: string) => {
    if (!userId || tried.has(userId)) return null
    tried.add(userId)
    const u = ctx.users.get(userId)
    if (!u) {
      skipped.push(`${label}: login not found`)
      return null
    }
    if (person.userId && userId === person.userId) {
      skipped.push(`${label} (${u.name}): can't confirm their own payslip`)
      return null
    }
    if (!u.eligible) {
      skipped.push(`${label} (${u.name}): ${u.ineligibleReason ?? "not eligible"}`)
      return null
    }
    return u
  }

  const line = attempt(person.managerUserId, "Line manager")
  if (line) return { kind: "assigned", userId: line.id, name: line.name, basis: "manager", skipped }
  if (!person.managerUserId) skipped.push("No line manager set")

  const siteIds = person.siteId != null ? (ctx.siteManagersBySite.get(person.siteId) ?? []) : []
  for (const id of siteIds) {
    const u = attempt(id, "Site manager")
    if (u) return { kind: "assigned", userId: u.id, name: u.name, basis: "site-manager", skipped }
  }
  if (!siteIds.length) skipped.push("No site manager")

  for (const id of ctx.hrFallbackUserIds) {
    const u = attempt(id, "HR")
    if (u) return { kind: "assigned", userId: u.id, name: u.name, basis: "hr-fallback", skipped }
  }

  return { kind: "unable", reason: "Unable to confirm — no manager", skipped }
}

export function resolveIndividualConfirmer(person: PersonFacts, ctx: ConfirmContext): IndividualResolution {
  if (!person.userId) return { kind: "unable", reason: "No app login linked to this person" }
  if (person.loginSuspended) return { kind: "unable", reason: "This person's login is suspended" }
  const u = ctx.users.get(person.userId)
  if (!u) return { kind: "unable", reason: "Login not found" }
  return { kind: "assigned", userId: u.id, name: u.name }
}

export type LiveConfirmation = {
  side: ConfirmSide
  byUserId: string
  byName: string
  basis: ConfirmerBasis
  at: string
  note: string | null
}

export type SideStatus =
  | { state: "confirmed"; byUserId: string; byName: string; basis: ConfirmerBasis; at: string; note: string | null }
  | { state: "pending"; confirmerUserId: string; confirmerName: string; basis: ConfirmerBasis }
  | { state: "unable"; reason: string }
  | { state: "not-required"; reason: string }
  /** HR exception (individual side only). NOT a confirmation and never shown as one. */
  | { state: "exception"; exceptionId: number; recordedByUserId: string; recordedByName: string; at: string; reason: string }

export type PayslipConfirmStatus = { manager: SideStatus; individual: SideStatus }

export type LiveException = { id: number; recordedByUserId: string; recordedByName: string; at: string; reason: string }

/**
 * No live confirmation rows → both sides pending (or unable/not-required). Never auto-confirmed.
 * A genuine individual confirmation always wins over an HR exception.
 */
export function confirmStatus(
  manager: ManagerResolution,
  individual: IndividualResolution,
  live: LiveConfirmation[],
  exception: LiveException | null = null,
): PayslipConfirmStatus {
  const liveFor = (side: ConfirmSide) => live.find((c) => c.side === side)
  const asConfirmed = (c: LiveConfirmation): SideStatus => ({
    state: "confirmed",
    byUserId: c.byUserId,
    byName: c.byName,
    basis: c.basis,
    at: c.at,
    note: c.note,
  })

  const m = liveFor("manager")
  const managerStatus: SideStatus = m
    ? asConfirmed(m)
    : manager.kind === "not-required"
      ? { state: "not-required", reason: manager.reason }
      : manager.kind === "assigned"
        ? { state: "pending", confirmerUserId: manager.userId, confirmerName: manager.name, basis: manager.basis }
        : { state: "unable", reason: manager.reason }

  const i = liveFor("individual")
  const individualStatus: SideStatus = i
    ? asConfirmed(i)
    : exception
      ? {
          state: "exception",
          exceptionId: exception.id,
          recordedByUserId: exception.recordedByUserId,
          recordedByName: exception.recordedByName,
          at: exception.at,
          reason: exception.reason,
        }
      : individual.kind === "assigned"
      ? { state: "pending", confirmerUserId: individual.userId, confirmerName: individual.name, basis: "self" }
      : { state: "unable", reason: individual.reason }

  return { manager: managerStatus, individual: individualStatus }
}

/** Only the resolved confirmer, signed in as themselves, can confirm a pending side. */
export function canConfirm(userId: string, status: SideStatus): boolean {
  return status.state === "pending" && status.confirmerUserId === userId
}

/** Only the person who made a confirmation can withdraw it (with a reason). */
export function canWithdraw(userId: string, status: SideStatus): boolean {
  return status.state === "confirmed" && status.byUserId === userId
}

export function validateNote(raw: unknown): { ok: true; note: string | null } | { ok: false; error: string } {
  const note = typeof raw === "string" ? raw.trim() : ""
  if (note.length > CONFIRM_NOTE_MAX) return { ok: false, error: `Keep the note under ${CONFIRM_NOTE_MAX} characters.` }
  return { ok: true, note: note || null }
}

export function validateWithdrawReason(raw: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = typeof raw === "string" ? raw.trim() : ""
  if (reason.length < WITHDRAW_REASON_MIN) return { ok: false, error: "Give a reason for withdrawing this confirmation." }
  if (reason.length > CONFIRM_NOTE_MAX) return { ok: false, error: `Keep the reason under ${CONFIRM_NOTE_MAX} characters.` }
  return { ok: true, reason }
}

export function periodLabel(taxYear: string | null, taxWeek: number | null): string {
  return taxYear && taxWeek != null ? `${taxYear} week ${taxWeek}` : "tax week not recorded"
}

export function managerTaskTitle(personName: string, taxYear: string | null, taxWeek: number | null): string {
  return `Confirm correct payment: ${personName} ${periodLabel(taxYear, taxWeek)}`
}

export function individualTaskTitle(taxYear: string | null, taxWeek: number | null): string {
  return `Confirm receipt: ${periodLabel(taxYear, taxWeek)} payslip`
}

export type ConfirmTask = {
  key: string
  side: ConfirmSide
  payslipId: number
  title: string
  detail: string
  href: string
  /** Upload date: when the task became actionable. */
  createdAt?: string | null
  /** Stage 8 flag date (upload + 7 days). */
  dueDate?: string | null
}

export type PayslipForTasks = {
  id: number
  personName: string
  taxYear: string | null
  taxWeek: number | null
  payDate: string | null
  status: PayslipConfirmStatus
  uploadedOn?: string | null
}

const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** The open confirmation tasks for one user. A task disappears as soon as its side is confirmed. */
export function tasksForUser(userId: string, payslips: PayslipForTasks[]): ConfirmTask[] {
  const tasks: ConfirmTask[] = []
  for (const p of payslips) {
    const paid = p.payDate ? `Paid ${p.payDate}` : "Pay date not recorded"
    const dates = p.uploadedOn ? { createdAt: p.uploadedOn.slice(0, 10), dueDate: plusDays(p.uploadedOn, 7) } : {}
    if (canConfirm(userId, p.status.manager))
      tasks.push({
        ...dates,
        key: `payslip-manager-${p.id}`,
        side: "manager",
        payslipId: p.id,
        title: managerTaskTitle(p.personName, p.taxYear, p.taxWeek),
        detail: `${paid} · as ${basisLabel((p.status.manager as { basis: ConfirmerBasis }).basis)}`,
        href: `/payslips/${p.id}`,
      })
    if (canConfirm(userId, p.status.individual))
      tasks.push({
        ...dates,
        key: `payslip-individual-${p.id}`,
        side: "individual",
        payslipId: p.id,
        title: individualTaskTitle(p.taxYear, p.taxWeek),
        detail: paid,
        href: `/payslips/${p.id}`,
      })
  }
  return tasks
}

export function basisLabel(basis: ConfirmerBasis): string {
  switch (basis) {
    case "manager":
      return "line manager"
    case "site-manager":
      return "site manager"
    case "hr-fallback":
      return "HR (no manager available)"
    case "self":
      return "the employee"
  }
}

export type BadgeTone = "done" | "pending" | "unable" | "muted" | "exception"
export type ConfirmBadge = { side: ConfirmSide; label: string; tone: BadgeTone; title: string }

export function confirmBadges(status: PayslipConfirmStatus): ConfirmBadge[] {
  const badge = (side: ConfirmSide, s: SideStatus): ConfirmBadge => {
    const who = side === "manager" ? "Manager" : "Individual"
    switch (s.state) {
      case "confirmed":
        return { side, label: `${who} ✓`, tone: "done", title: `${who} confirmed by ${s.byName}` }
      case "pending":
        return { side, label: `${who} pending`, tone: "pending", title: `Waiting for ${s.confirmerName}` }
      case "unable":
        return { side, label: `${who} unable`, tone: "unable", title: s.reason }
      case "not-required":
        return { side, label: "Individual only", tone: "muted", title: s.reason }
      case "exception":
        return {
          side,
          label: "HR exception",
          tone: "exception",
          title: `${EXCEPTION_LABEL} — recorded by ${s.recordedByName}: ${s.reason}`,
        }
    }
  }
  return [badge("manager", status.manager), badge("individual", status.individual)]
}

export const CONFIRM_FILTERS = {
  all: "All payslips",
  unconfirmed: "Not fully confirmed",
  "manager-pending": "Manager pending",
  "individual-pending": "Individual pending",
  unable: "Unable to confirm",
  exception: "HR exception recorded",
  confirmed: "Fully confirmed",
} as const
export type ConfirmFilter = keyof typeof CONFIRM_FILTERS

export function parseConfirmFilter(raw: string | undefined): ConfirmFilter {
  return raw && raw in CONFIRM_FILTERS ? (raw as ConfirmFilter) : "all"
}

const settled = (s: SideStatus) => s.state === "confirmed" || s.state === "not-required"

/** Both sides genuinely confirmed (or not required). An HR exception NEVER makes a payslip fully confirmed. */
export function isFullyConfirmed(status: PayslipConfirmStatus): boolean {
  return settled(status.manager) && settled(status.individual)
}

/** Out of the chase view: every side is confirmed, not required, or carries an HR exception. */
export function isResolvedForChase(status: PayslipConfirmStatus): boolean {
  const ok = (s: SideStatus) => settled(s) || s.state === "exception"
  return ok(status.manager) && ok(status.individual)
}

/** HR filter by status and (optionally) by the pending manager-side confirmer. */
export function matchesConfirmFilter(
  status: PayslipConfirmStatus,
  filter: ConfirmFilter,
  managerUserId?: string,
): boolean {
  if (managerUserId) {
    const m = status.manager
    const mine =
      (m.state === "pending" && m.confirmerUserId === managerUserId) ||
      (m.state === "confirmed" && m.byUserId === managerUserId)
    if (!mine) return false
  }
  switch (filter) {
    case "all":
      return true
    case "unconfirmed":
      return !isFullyConfirmed(status)
    case "manager-pending":
      return status.manager.state === "pending"
    case "individual-pending":
      return status.individual.state === "pending"
    case "unable":
      return status.manager.state === "unable" || status.individual.state === "unable"
    case "exception":
      return status.individual.state === "exception"
    case "confirmed":
      return isFullyConfirmed(status)
  }
}

// ---- Compliance findings ---------------------------------------------------

export type PayslipConfirmFindingKind =
  | "payslip-manager-unconfirmed"
  | "payslip-individual-unconfirmed"
  | "payslip-unable-to-confirm"

export type PayslipConfirmFinding = {
  dedupeKey: string
  barberId: number
  kind: PayslipConfirmFindingKind
  title: string
  detail: string
  dueDate: string | null
  /** When the side became actionable: the later of pay date and upload date. */
  raisedOn: string
}

export type PayslipForFindings = PayslipForTasks & { barberId: number; uploadedOn: string }

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Due = PAYSLIP_CONFIRM_DAYS after the later of the pay date and the upload date. */
export function confirmDueDate(payDate: string | null, uploadedOn: string): string {
  const base = payDate && payDate > uploadedOn ? payDate : uploadedOn
  return addDays(base, PAYSLIP_CONFIRM_DAYS)
}

/**
 * Pending sides are flagged once overdue; unable sides are flagged at once
 * (nobody can clear them). Not-required (top of hierarchy) is never flagged.
 */
export function payslipConfirmFindings(rows: PayslipForFindings[], today: string): PayslipConfirmFinding[] {
  const out: PayslipConfirmFinding[] = []
  for (const p of rows) {
    const period = periodLabel(p.taxYear, p.taxWeek)
    const due = confirmDueDate(p.payDate, p.uploadedOn)
    const uploaded = p.uploadedOn.slice(0, 10)
    const raisedOn = p.payDate && p.payDate > uploaded ? p.payDate : uploaded
    for (const side of ["manager", "individual"] as const) {
      const s = p.status[side]
      if (s.state === "unable") {
        out.push({
          dedupeKey: `payslip-unable:${p.id}:${side}`,
          barberId: p.barberId,
          kind: "payslip-unable-to-confirm",
          title: `${p.personName} ${period}: ${side} confirmation unable — ${s.reason}`,
          detail: `Payslip #${p.id}. ${s.reason}. Nobody has been asked to confirm this side; HR must decide how to evidence it.`,
          dueDate: null,
          raisedOn,
        })
      } else if (s.state === "pending" && today > due) {
        out.push({
          dedupeKey: `payslip-unconfirmed:${p.id}:${side}`,
          barberId: p.barberId,
          kind: side === "manager" ? "payslip-manager-unconfirmed" : "payslip-individual-unconfirmed",
          title:
            side === "manager"
              ? `${p.personName} ${period}: payment not confirmed by ${s.confirmerName}`
              : `${p.personName} ${period}: receipt not confirmed`,
          detail: `Payslip #${p.id}, due ${due}. Waiting for ${s.confirmerName} (${basisLabel(s.basis)}).`,
          dueDate: due,
          raisedOn,
        })
      }
    }
  }
  return out
}

/** Site managers from a free-text sites.manager_name ("Cosmin / Mario"), in written order. */
export function matchSiteManagerNames(managerName: string | null, users: { id: string; name: string }[]): string[] {
  const mn = (managerName ?? "").toLowerCase()
  if (!mn) return []
  const tokens = mn
    .split(/[/,&]|\band\b/)
    .map((t) => t.trim())
    .filter(Boolean)
  const ids: string[] = []
  for (const t of tokens) {
    for (const u of users) {
      const full = u.name.toLowerCase().trim()
      const first = full.split(/\s+/)[0] ?? full
      if ((full.includes(t) || (first && t.includes(first))) && !ids.includes(u.id)) ids.push(u.id)
    }
  }
  return ids
}
