// Stage 12 — takings manager confirmation + live re-attestation. Pure and
// client-safe. Every value-write point builds its "covered values" with the
// functions below, so an attestation and a later edit always compare like with like.

import {
  ATTESTATION_SCOPE_LABEL,
  attestationState,
  changedFields,
  checkAttestation,
  invalidateOnChange,
  type Attestation,
} from "@/lib/confirmation-rules-shared"
import { UNROUTED_QUEUE_LABEL, type RoutedItem, type RoutingDirectory } from "@/lib/routing/routing-shared"

type Covered = Record<string, string | number | boolean | null>

const money = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v))
const day = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)

// --- Record keys -------------------------------------------------------------

export const siteWeekKey = (siteId: number, weekEnding: string) => `site:${siteId}:${weekEnding}`
export const takingsKey = (barberId: number, weekEnding: string) => `takings:${barberId}:${weekEnding}`
export const leaveKey = (leaveId: number) => `leave:${leaveId}`
export const payslipKey = (payslipId: number) => `payslip:${payslipId}`

// --- Covered values ----------------------------------------------------------

export function siteWeekValues(i: {
  siteId: number
  weekEnding: string
  headcountConfirmed: number | null
  subletting: unknown
  takingsTotal: unknown
}): Covered {
  return {
    siteId: i.siteId,
    weekEnding: i.weekEnding,
    headcountConfirmed: num(i.headcountConfirmed),
    subletting: money(i.subletting),
    takingsTotal: money(i.takingsTotal),
  }
}

export function takingsValues(r: {
  barberId: number
  weekEnding: string
  cash: unknown
  card: unknown
  cashRent: unknown
  cardRent: unknown
  tips?: unknown
}): Covered {
  return {
    barberId: r.barberId,
    weekEnding: r.weekEnding,
    cash: money(r.cash) ?? 0,
    card: money(r.card) ?? 0,
    total: (money(r.cash) ?? 0) + (money(r.card) ?? 0),
    cashRent: money(r.cashRent) ?? 0,
    cardRent: money(r.cardRent) ?? 0,
    tips: money(r.tips) ?? 0,
  }
}

export function holidayValues(r: { barberId: number; startDate: unknown; endDate: unknown; days: unknown; hours?: unknown }): Covered {
  return {
    barberId: r.barberId,
    startDate: day(r.startDate),
    endDate: day(r.endDate),
    days: num(r.days) ?? 0,
    hours: money(r.hours),
  }
}

export function payslipValues(r: {
  payslipId: number
  barberId: number
  payDate: unknown
  grossPay: unknown
  netPay: unknown
  totalDeductions: unknown
  hoursPaid: unknown
}): Covered {
  return {
    payslipId: r.payslipId,
    barberId: r.barberId,
    payDate: day(r.payDate),
    grossPay: money(r.grossPay),
    netPay: money(r.netPay),
    totalDeductions: money(r.totalDeductions),
    hoursPaid: money(r.hoursPaid),
  }
}

// --- 1. Takings manager confirmation ----------------------------------------

export type TakingsConfirmInput = {
  ticked: unknown
  version: unknown
  confirmerUserId: string
  confirmerIsHr: boolean
  barberUserId: string | null
  /** The barber's manager, only if that account is active. */
  managerUserId: string | null
  siteManagerUserIds: string[]
  ceoUserId: string | null
  takingsEntered: boolean
}

/** Who should confirm a barber's takings as their manager, in order of precedence. */
export function takingsConfirmers(i: Pick<TakingsConfirmInput, "barberUserId" | "managerUserId" | "siteManagerUserIds" | "ceoUserId">): {
  userIds: string[]
  basis: "manager" | "site-manager" | "none"
} {
  const notSelf = (id: string | null): id is string => !!id && id !== i.barberUserId
  if (notSelf(i.managerUserId) && i.managerUserId !== i.ceoUserId) return { userIds: [i.managerUserId], basis: "manager" }
  const site = i.siteManagerUserIds.filter((id) => notSelf(id) && id !== i.ceoUserId)
  if (site.length) return { userIds: site, basis: "site-manager" }
  return { userIds: [], basis: "none" }
}

export const TAKINGS_SELF_MESSAGE =
  "You can't confirm your own takings as manager. Confirm your payment as a barber; your manager confirms the takings."

export function checkTakingsManagerConfirm(i: TakingsConfirmInput): { ok: true; version: string } | { ok: false; error: string } {
  const att = checkAttestation(i.ticked, i.version)
  if (!att.ok) return att
  if (!i.takingsEntered) return { ok: false, error: "No takings have been entered for this week yet." }
  if (i.barberUserId && i.confirmerUserId === i.barberUserId) return { ok: false, error: TAKINGS_SELF_MESSAGE }
  const { userIds } = takingsConfirmers(i)
  // HR may step in only when nobody else can confirm.
  if (userIds.includes(i.confirmerUserId) || (userIds.length === 0 && i.confirmerIsHr)) return att
  return { ok: false, error: "Only this barber's manager can confirm their takings." }
}

// --- 2. Live re-attestation --------------------------------------------------

export type ReattestPlan = {
  attestation: Attestation
  changed: string[]
  audits: { action: "value-changed" | "attestation-invalidated"; summary: string; detail: Record<string, unknown> }[]
}

/**
 * A write changed the values a live attestation covered. Returns the invalidated
 * attestation and the audit lines (the change itself, then the invalidation), or
 * null when nothing covered changed or there's no live attestation.
 */
export function planReattestation(att: Attestation | null, next: Covered, at: string, by: string): ReattestPlan | null {
  if (!att) return null
  const inv = invalidateOnChange(att, next, at, by)
  if (!inv) return null
  const changed = inv.audit.detail.changed
  const before = Object.fromEntries(changed.map((k) => [k, att.values[k] ?? null]))
  const after = Object.fromEntries(changed.map((k) => [k, next[k] ?? null]))
  return {
    attestation: inv.attestation,
    changed,
    audits: [
      {
        action: "value-changed",
        summary: `${ATTESTATION_SCOPE_LABEL[att.scope]} values changed for ${att.period} by ${by}: ${changed.join(", ")}`,
        detail: { recordKey: att.recordKey, before, after },
      },
      { action: "attestation-invalidated", summary: inv.audit.summary, detail: { ...inv.audit.detail, attestedBy: att.attestedByName } },
    ],
  }
}

/** A confirmation counts as complete only while its attestation is still valid for the current values. */
export function isConfirmationComplete(att: Attestation | null, current: Covered): boolean {
  return attestationState(att, current).state === "valid"
}

/** Audit line for a re-attestation that replaces an invalidated one. */
export function reattestedAudit(prior: Attestation | null, next: Attestation) {
  if (!prior?.invalidatedAt) return null
  return {
    action: "re-attested" as const,
    summary: `${ATTESTATION_SCOPE_LABEL[next.scope]} for ${next.period} re-attested by ${next.attestedByName}`,
    detail: {
      recordKey: next.recordKey,
      invalidatedAt: prior.invalidatedAt,
      changed: changedFields(prior.values, next.values),
      version: next.version,
    },
  }
}

// --- Routing -----------------------------------------------------------------

export type TakingsManagerInput = {
  barberId: number
  barberName: string
  barberUserId: string | null
  managerUserId: string | null
  siteId: number
  weekEnding: string
  /** Latest attestation for this barber-week, or null. */
  attestation: Attestation | null
  current: Covered
}

export function routeTakingsManager(i: TakingsManagerInput, dir: RoutingDirectory, nameOf: (id: string) => string): RoutedItem | null {
  const state = attestationState(i.attestation, i.current)
  if (state.state === "valid") return null
  const stale = state.state === "stale"
  const who = takingsConfirmers({
    barberUserId: i.barberUserId,
    managerUserId: i.managerUserId,
    siteManagerUserIds: (dir.siteManagers[i.siteId] ?? []).map((p) => p.userId),
    ceoUserId: dir.ceo?.userId ?? null,
  })
  const base = {
    key: `takings-manager:${i.barberId}:${i.weekEnding}`,
    category: "Takings" as const,
    title: `${stale ? "Re-confirm" : "Confirm"} takings: ${i.barberName}`,
    detail: stale ? `W/E ${i.weekEnding} · ${state.reason}` : `W/E ${i.weekEnding} · attestation required`,
    href: `/team/takings-confirm/${i.barberId}?week=${i.weekEnding}`,
    siteId: i.siteId,
    escalated: false,
    overdue: false,
    roleLabel: "As manager",
  }
  if (!who.userIds.length)
    return {
      ...base,
      ownerUserIds: dir.coo ? [dir.coo.userId] : [],
      ownerLabel: UNROUTED_QUEUE_LABEL,
      rule: "unrouted",
      reason: "No manager or site manager (other than the barber) to confirm these takings",
      unrouted: true,
    }
  return {
    ...base,
    ownerUserIds: who.userIds,
    ownerLabel: who.userIds.map(nameOf).join(" / "),
    rule: "takings",
    reason: who.basis === "manager" ? "You're this barber's manager" : "You're the site manager (no other manager on record)",
    unrouted: false,
  }
}
