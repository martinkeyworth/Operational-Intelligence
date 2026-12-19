// Stage 12 confirmation + holiday rules. Pure and client-safe (no db imports):
// the server actions, routing, My actions and tests all use these same rules.

const round4 = (n: number) => Math.round(n * 10000) / 10000

// ---------------------------------------------------------------------------
// 1. Cavendish subletting value
// ---------------------------------------------------------------------------

export const SUBLET_MAX = 100_000

/** Sites that must record a subletting value before their weekly confirmation. */
export function requiresSublettingValue(siteName: string | null | undefined): boolean {
  return /cavendish/i.test(siteName ?? "")
}

/** "Entered 0" and "not entered" are different states and are kept apart. */
export type SublettingEntry = { state: "entered"; amount: number } | { state: "not-entered" }

export const SUBLET_MISSING_MESSAGE =
  "Enter this week's subletting value before confirming. If there was no subletting income, enter 0."

/** Parse the posted subletting field. Blank is an error, never a silent 0. */
export function parseSublettingInput(raw: unknown): { ok: true; amount: number } | { ok: false; error: string } {
  if (raw == null) return { ok: false, error: SUBLET_MISSING_MESSAGE }
  const s = String(raw).trim()
  if (s === "") return { ok: false, error: SUBLET_MISSING_MESSAGE }
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return { ok: false, error: "Subletting value must be a number in pounds, e.g. 0 or 950.00." }
  const amount = Number(s)
  if (amount > SUBLET_MAX) return { ok: false, error: `Subletting value looks too large (max £${SUBLET_MAX.toLocaleString("en-GB")}).` }
  return { ok: true, amount: Math.round(amount * 100) / 100 }
}

/** A stored subletting row means "entered" (including an explicit 0); no row means "not entered". */
export function sublettingEntryFor(row: { amount: string | number | null } | null | undefined): SublettingEntry {
  if (!row || row.amount == null || String(row.amount).trim() === "") return { state: "not-entered" }
  const amount = Number(row.amount)
  return Number.isFinite(amount) ? { state: "entered", amount } : { state: "not-entered" }
}

/** Blocks a Cavendish site confirmation until a value (0 allowed) is entered for the period. */
export function checkSiteConfirmSubletting(
  siteName: string | null | undefined,
  entry: SublettingEntry,
): { ok: true } | { ok: false; error: string } {
  if (!requiresSublettingValue(siteName)) return { ok: true }
  return entry.state === "entered" ? { ok: true } : { ok: false, error: SUBLET_MISSING_MESSAGE }
}

export type SublettingAudit = {
  action: "subletting-entered" | "subletting-changed"
  summary: string
  detail: { weekEnding: string; before: number | null; after: number; enteredBy: string }
} | null

/** Audit entry for a subletting save. Re-saving the same value is not an audit event. */
export function sublettingAudit(before: SublettingEntry, after: number, weekEnding: string, enteredBy: string): SublettingAudit {
  if (before.state === "entered" && before.amount === after) return null
  const prev = before.state === "entered" ? before.amount : null
  return {
    action: prev == null ? "subletting-entered" : "subletting-changed",
    summary:
      prev == null
        ? `Subletting for w/e ${weekEnding} entered as £${after.toFixed(2)} by ${enteredBy}`
        : `Subletting for w/e ${weekEnding} changed £${prev.toFixed(2)} → £${after.toFixed(2)} by ${enteredBy}`,
    detail: { weekEnding, before: prev, after, enteredBy },
  }
}

// ---------------------------------------------------------------------------
// 2. Manager confirmation attestation
// ---------------------------------------------------------------------------

export const ATTESTATION_VERSION = "2026-12-v1"
export const ATTESTATION_TEXT =
  "I confirm that all of the information in this confirmation is true and accurate."

export type AttestationScope = "site-confirmation" | "takings-manager" | "takings-barber" | "payslip-manager" | "holiday-approval"

export const ATTESTATION_SCOPE_LABEL: Record<AttestationScope, string> = {
  "site-confirmation": "Site weekly confirmation",
  "takings-manager": "Takings manager confirmation",
  "takings-barber": "Barber weekly takings attestation",
  "payslip-manager": "Payslip manager confirmation",
  "holiday-approval": "Holiday approval",
}

export const ATTESTATION_MISSING_MESSAGE =
  "Tick the declaration that all information is true and accurate before confirming."

/** The posted form must carry a ticked box AND the version of the wording the manager saw. */
export function checkAttestation(
  ticked: unknown,
  version: unknown,
): { ok: true; version: string } | { ok: false; error: string } {
  const t = String(ticked ?? "").toLowerCase()
  if (!["on", "yes", "true", "1"].includes(t)) return { ok: false, error: ATTESTATION_MISSING_MESSAGE }
  if (String(version ?? "") !== ATTESTATION_VERSION)
    return { ok: false, error: "The declaration wording has been updated. Reload the page and confirm again." }
  return { ok: true, version: ATTESTATION_VERSION }
}

type Jsonish = string | number | boolean | null | Jsonish[] | { [k: string]: Jsonish | undefined }

/** Order-independent serialisation so the same values always fingerprint the same way. */
export function stableStringify(v: unknown): string {
  if (v === undefined) return "null"
  if (v === null || typeof v !== "object") return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(",")}}`
}

/** FNV-1a 32-bit (twice, different seeds) — client-safe, no crypto import. */
export function fingerprint(values: Record<string, Jsonish | undefined>): string {
  const s = stableStringify(values)
  const h = (seed: number) => {
    let x = seed >>> 0
    for (let i = 0; i < s.length; i++) {
      x ^= s.charCodeAt(i)
      x = Math.imul(x, 0x01000193) >>> 0
    }
    return x.toString(16).padStart(8, "0")
  }
  return `${h(0x811c9dc5)}${h(0x01000193)}`
}

export type Attestation = {
  scope: AttestationScope
  /** e.g. "site:3:2026-12-12", "payslip:41", "leave:88". */
  recordKey: string
  period: string
  version: string
  text: string
  attestedByUserId: string
  attestedByName: string
  attestedAt: string
  /** The values the attestation covered, and their fingerprint. */
  values: Record<string, Jsonish | undefined>
  valuesFingerprint: string
  /** Set when the covered values change afterwards. */
  invalidatedAt: string | null
}

export function buildAttestation(a: {
  scope: AttestationScope
  recordKey: string
  period: string
  attestedByUserId: string
  attestedByName: string
  attestedAt: string
  values: Record<string, Jsonish | undefined>
}): Attestation {
  return {
    ...a,
    version: ATTESTATION_VERSION,
    text: ATTESTATION_TEXT,
    valuesFingerprint: fingerprint(a.values),
    invalidatedAt: null,
  }
}

/** Fields whose values differ between what was attested and what's there now. */
export function changedFields(attested: Record<string, unknown>, current: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(attested), ...Object.keys(current)])
  return [...keys].filter((k) => stableStringify(attested[k]) !== stableStringify(current[k])).sort()
}

export type AttestationState =
  | { state: "valid" }
  | { state: "missing" }
  | { state: "stale"; changed: string[]; reason: string }

/** A confirmation only stands while its attestation still matches the current values and wording. */
export function attestationState(att: Attestation | null, current: Record<string, Jsonish | undefined>): AttestationState {
  if (!att) return { state: "missing" }
  if (att.invalidatedAt) return { state: "stale", changed: [], reason: "Invalidated after a change; re-attest and re-confirm." }
  if (att.version !== ATTESTATION_VERSION)
    return { state: "stale", changed: [], reason: `Attested under wording ${att.version}; current wording is ${ATTESTATION_VERSION}.` }
  if (fingerprint(current) === att.valuesFingerprint) return { state: "valid" }
  const changed = changedFields(att.values, current)
  return { state: "stale", changed, reason: `Changed since attestation: ${changed.join(", ") || "values"}. Re-attest and re-confirm.` }
}

/**
 * When confirmed values are edited: returns the invalidated attestation and an
 * audit line, or null when nothing the attestation covered has changed.
 */
export function invalidateOnChange(
  att: Attestation,
  next: Record<string, Jsonish | undefined>,
  at: string,
  by: string,
): { attestation: Attestation; audit: { action: "attestation-invalidated"; summary: string; detail: { recordKey: string; changed: string[] } } } | null {
  if (att.invalidatedAt) return null
  const changed = changedFields(att.values, next)
  if (!changed.length) return null
  return {
    attestation: { ...att, invalidatedAt: at },
    audit: {
      action: "attestation-invalidated",
      summary: `${ATTESTATION_SCOPE_LABEL[att.scope]} for ${att.period} needs re-confirming: ${changed.join(", ")} changed by ${by}`,
      detail: { recordKey: att.recordKey, changed },
    },
  }
}

// ---------------------------------------------------------------------------
// 3. Dual role: barber + site manager
// ---------------------------------------------------------------------------

export type ConfirmRole = "barber" | "site-manager"

export const ROLE_LABEL: Record<ConfirmRole, string> = {
  barber: "As barber",
  "site-manager": "As site manager",
}

export type RolePerson = { userId: string; isBarberAtSite: boolean; isSiteManagerOf: boolean }

/** Every capacity the person must confirm in for this site-week. Neither substitutes for the other. */
export function requiredRoles(p: RolePerson): ConfirmRole[] {
  const roles: ConfirmRole[] = []
  if (p.isBarberAtSite) roles.push("barber")
  if (p.isSiteManagerOf) roles.push("site-manager")
  return roles
}

/** Distinct dedupe key per role, so the same person's two confirmations are never collapsed. */
export const roleConfirmKey = (siteId: number, weekEnding: string, userId: string, role: ConfirmRole) =>
  `role-confirm:${siteId}:${weekEnding}:${userId}:${role}`

export type RoleConfirmation = { userId: string; role: ConfirmRole; attested: boolean }

/** Complete only when every required role is confirmed in that role; the manager role also needs attestation. */
export function roleConfirmationsComplete(
  userId: string,
  required: ConfirmRole[],
  done: RoleConfirmation[],
): { complete: boolean; missing: ConfirmRole[]; unattested: ConfirmRole[] } {
  const mine = done.filter((d) => d.userId === userId)
  const missing = required.filter((r) => !mine.some((d) => d.role === r))
  const unattested = required.filter(
    (r) => r === "site-manager" && mine.some((d) => d.role === r) && !mine.some((d) => d.role === r && d.attested),
  )
  return { complete: missing.length === 0 && unattested.length === 0, missing, unattested }
}

/** Refuses using one role's confirmation to satisfy the other. */
export function checkRoleConfirmation(
  required: ConfirmRole[],
  role: ConfirmRole,
  attested: boolean,
): { ok: true } | { ok: false; error: string } {
  if (!required.includes(role)) return { ok: false, error: `You don't hold the ${ROLE_LABEL[role].toLowerCase().replace("as ", "")} role for this site.` }
  if (role === "site-manager" && !attested) return { ok: false, error: ATTESTATION_MISSING_MESSAGE }
  return { ok: true }
}

// ---------------------------------------------------------------------------
// 4. Employed holiday accrual + insufficient entitlement
// ---------------------------------------------------------------------------

export type EmploymentBasis = "employed" | "self-employed"

export type HolidayFigures = {
  /** Accrued to the request's start date (locked statutory rule version). */
  accruedHours: number
  carriedInHours: number
  takenHours: number
  /** Approved but not yet taken. */
  approvedAheadHours: number
  /** Other people's-pending is irrelevant: this is the requester's own pending reservations, excluding this request. */
  pendingReservedHours: number
  availableHours: number
  requestedHours: number
}

export type HolidayDecision =
  | { decision: "allow"; figures: HolidayFigures; reason: string }
  | { decision: "decline"; figures: HolidayFigures; reason: string }
  | { decision: "not-applicable"; figures: null; reason: string }
  | { decision: "cannot-calculate"; figures: null; reason: string }

export const STATUTORY_RULE_VERSION = "uk-5.6wk-28d-cap-2026"

/**
 * Accrued, taken, pending, available and requested — the same figures the
 * requester and the approving manager both see. Pending reservations count
 * against availability, so two pending requests can't double-spend.
 */
export function decideHolidayRequest(i: {
  basis: EmploymentBasis
  accruedHours: number | null
  carriedInHours: number
  takenHours: number
  approvedAheadHours: number
  pendingReservedHours: number
  requestedHours: number
}): HolidayDecision {
  if (i.basis === "self-employed")
    return { decision: "not-applicable", figures: null, reason: "Self-employed: no holiday entitlement or accrual applies." }
  if (i.accruedHours == null)
    return {
      decision: "cannot-calculate",
      figures: null,
      reason: "Accrued holiday can't be worked out yet (start date or contracted hours missing). HR needs to add them.",
    }
  const availableHours = round4(i.accruedHours + i.carriedInHours - i.takenHours - i.approvedAheadHours - i.pendingReservedHours)
  const figures: HolidayFigures = {
    accruedHours: round4(i.accruedHours),
    carriedInHours: round4(i.carriedInHours),
    takenHours: round4(i.takenHours),
    approvedAheadHours: round4(i.approvedAheadHours),
    pendingReservedHours: round4(i.pendingReservedHours),
    availableHours,
    requestedHours: round4(i.requestedHours),
  }
  if (i.requestedHours > availableHours + 1e-9)
    return {
      decision: "decline",
      figures,
      reason: `Insufficient accrued holiday: requested ${fmtH(i.requestedHours)}, available ${fmtH(Math.max(0, availableHours))} (accrued ${fmtH(figures.accruedHours)}${figures.carriedInHours ? ` + carried ${fmtH(figures.carriedInHours)}` : ""} − taken ${fmtH(figures.takenHours)} − approved ahead ${fmtH(figures.approvedAheadHours)} − pending ${fmtH(figures.pendingReservedHours)}).`,
    }
  return { decision: "allow", figures, reason: `Within accrued holiday: ${fmtH(availableHours - i.requestedHours)} left after this request.` }
}

/** A manager can only approve when the request fits the accrued balance (this request excluded from pending). */
export function canManagerApprove(d: HolidayDecision): { ok: true } | { ok: false; error: string } {
  if (d.decision === "allow") return { ok: true }
  return { ok: false, error: d.decision === "decline" ? `Can't approve. ${d.reason}` : d.reason }
}

const fmtH = (h: number) => `${Math.round(h * 100) / 100}h`

// ---------------------------------------------------------------------------
// 5. Recognised holidays — 25 Dec + 1 Jan only
// ---------------------------------------------------------------------------

export const RECOGNISED_HOLIDAYS_POLICY = {
  version: "2026-12-v1",
  days: [
    { month: 12, day: 25, name: "Christmas Day" },
    { month: 1, day: 1, name: "New Year's Day" },
  ],
  /**
   * Decided by Martin, 17 Dec 2026: no substitute day is ever recognised when
   * 25 Dec / 1 Jan falls on a weekend. Boxing Day and every bank-holiday
   * substitute day (e.g. Mon 28 Dec 2026) are ordinary rota-driven days.
   */
  weekendSubstitute: null as null,
  decidedBy: "Martin",
  decidedAt: "2026-12-17",
} as const

/** Name of the recognised holiday on that date, or null. Other bank holidays return null. */
export function recognisedHolidayOn(iso: string): string | null {
  const m = Number(iso.slice(5, 7))
  const d = Number(iso.slice(8, 10))
  return RECOGNISED_HOLIDAYS_POLICY.days.find((r) => r.month === m && r.day === d)?.name ?? null
}

/** Business closure day: only the recognised holidays. */
export const isClosureDay = (iso: string) => recognisedHolidayOn(iso) != null

/**
 * Which booked dates come off entitlement. Recognised holidays are closures
 * (not deducted); every other day — including other bank holidays — is.
 */
export function entitlementDeductibleDates(dates: string[]): string[] {
  return dates.filter((d) => !isClosureDay(d))
}

const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay()

/** Recognised holidays falling on a weekend in `year` — shown for information only, never substituted. */
export function recognisedOnWeekend(year: number): { date: string; name: string }[] {
  return RECOGNISED_HOLIDAYS_POLICY.days
    .map((r) => ({ date: `${year}-${String(r.month).padStart(2, "0")}-${String(r.day).padStart(2, "0")}`, name: r.name }))
    .filter((r) => [0, 6].includes(weekday(r.date)))
}
