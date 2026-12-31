// "Confirm with exceptions": the COO override of a site's weekly confirmation.
// Pure and client-safe (no db): the server action, loaders, UI and tests all use
// these same rules. Nothing here names a site, a manager or a week: the site and
// week are always those of the confirmation being overridden.

import { COO_EMAIL } from "@/lib/access-types"
import { ukDate } from "@/lib/dates-shared"

export const OVERRIDE_STATE_LABEL = "Confirmed with exceptions — COO override"
export const OVERRIDE_FLAG_LABEL = "COO override — manager has not confirmed"

export const OVERRIDE_ATTESTATION_VERSION = "2026-12-override-v1"
/** Deliberately does NOT assert money collected: the exceptions stand in its place. */
export const OVERRIDE_ATTESTATION_TEXT =
  "I attest that the figures shown are as entered. I am not asserting that money has been collected; the exceptions recorded below stand in its place."

export const EXCEPTION_TYPES = [
  "RTB_NOT_RECEIVED",
  "CASH_NOT_BANKED",
  "CARD_NOT_PROCESSED",
  "SOCIAL_NOT_ATTESTED",
  "OTHER",
] as const
export type ExceptionType = (typeof EXCEPTION_TYPES)[number]

export const EXCEPTION_LABEL: Record<ExceptionType, string> = {
  RTB_NOT_RECEIVED: "RTB not received",
  CASH_NOT_BANKED: "Cash not banked",
  CARD_NOT_PROCESSED: "Card not processed",
  SOCIAL_NOT_ATTESTED: "Social activity not attested",
  OTHER: "Other",
}

/** Types that must carry an amount outstanding, to the penny. */
export const AMOUNT_REQUIRED: ReadonlySet<ExceptionType> = new Set(["RTB_NOT_RECEIVED", "CASH_NOT_BANKED", "CARD_NOT_PROCESSED"])
/** Types that must carry a written explanation. */
export const NOTE_REQUIRED: ReadonlySet<ExceptionType> = new Set(["SOCIAL_NOT_ATTESTED", "OTHER"])

export const MAX_EXCEPTION_PENCE = 100_000_000
export const MAX_NOTE_CHARS = 2000

export type OverrideException = { type: ExceptionType; amountPence: number | null; note: string | null }

export type OverrideAssertions = {
  figuresAsEntered: true
  /** Never made on an override: the exception stands in its place. */
  moneyCollected: false
  /** True only if the COO explicitly attested social activity. */
  socialActivityAttested: boolean
}

// --- money ----------------------------------------------------------------------

/** Pounds text ("119", "119.00", "£1,234.5") → integer pence, or null. No float maths. */
export function poundsToPence(raw: unknown): number | null {
  if (raw == null) return null
  const s = String(raw).trim().replace(/^£/, "").replace(/,/g, "")
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return null
  const pence = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0")
  return Number.isSafeInteger(pence) ? pence : null
}

export const penceToPounds = (p: number) => `£${(p / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// --- access ---------------------------------------------------------------------

export const isCooEmail = (email: string | null | undefined) => (email ?? "").trim().toLowerCase() === COO_EMAIL

export type OverrideAccessInput = {
  actorEmail: string | null | undefined
  actorUserId: string
  /** Structured manager user ids for the site being overridden (may be empty). */
  siteManagerUserIds: readonly string[]
  /** True when the actor is a manager of this site by any other rule (named / Manager role). */
  actorManagesSite: boolean
}

export type Refusal = { ok: false; error: string }

/**
 * COO only, and never for a site the COO himself manages: the override is a
 * check on a manager's week by someone other than that manager.
 */
export function overrideAccess(i: OverrideAccessInput): { ok: true } | Refusal {
  if (!isCooEmail(i.actorEmail)) return { ok: false, error: "Only the COO can confirm a site week with exceptions." }
  if (i.actorManagesSite || i.siteManagerUserIds.includes(i.actorUserId))
    return { ok: false, error: "The COO cannot override the week of a site they manage themselves. Use the standard confirmation." }
  return { ok: true }
}

// --- input ----------------------------------------------------------------------

type RawException = { type?: unknown; amount?: unknown; note?: unknown }

export function parseExceptionsInput(raw: unknown): { ok: true; exceptions: OverrideException[] } | Refusal {
  let list: unknown = raw
  if (typeof raw === "string") {
    if (!raw.trim()) return { ok: true, exceptions: [] }
    try {
      list = JSON.parse(raw)
    } catch {
      return { ok: false, error: "The exceptions could not be read. Nothing was saved." }
    }
  }
  if (list == null) return { ok: true, exceptions: [] }
  if (!Array.isArray(list)) return { ok: false, error: "The exceptions could not be read. Nothing was saved." }
  const out: OverrideException[] = []
  for (const e of list as RawException[]) {
    const type = e?.type
    if (typeof type !== "string" || !(EXCEPTION_TYPES as readonly string[]).includes(type))
      return { ok: false, error: "Unknown exception type. Nothing was saved." }
    const t = type as ExceptionType
    const note = typeof e.note === "string" && e.note.trim() ? e.note.trim() : null
    if (note && note.length > MAX_NOTE_CHARS) return { ok: false, error: `Exception notes are limited to ${MAX_NOTE_CHARS} characters.` }
    let amountPence: number | null = null
    if (AMOUNT_REQUIRED.has(t)) {
      amountPence = poundsToPence(e.amount)
      if (amountPence == null || amountPence <= 0)
        return { ok: false, error: `${EXCEPTION_LABEL[t]}: enter the amount outstanding in pounds and pence, e.g. 119 or 119.50.` }
      if (amountPence > MAX_EXCEPTION_PENCE) return { ok: false, error: `${EXCEPTION_LABEL[t]}: the amount looks too large.` }
    } else if (e.amount != null && String(e.amount).trim() !== "") {
      amountPence = poundsToPence(e.amount)
      if (amountPence == null) return { ok: false, error: `${EXCEPTION_LABEL[t]}: the amount is not a valid number of pounds.` }
    }
    if (NOTE_REQUIRED.has(t) && !note) return { ok: false, error: `${EXCEPTION_LABEL[t]}: add a note explaining it.` }
    out.push({ type: t, amountPence, note })
  }
  return { ok: true, exceptions: out }
}

// --- the override decision ------------------------------------------------------

export type WeekConfirmationFacts = {
  /** site_confirmations.confirmed for the week. */
  confirmed: boolean
  /** An active (uncleared) override already exists for the week. */
  hasActiveOverride: boolean
  /** The week has takings figures to attest to. */
  figuresPresent: boolean
  /** Existing Cavendish rule (lib/confirmation-rules-shared): value entered, 0 allowed. */
  sublettingOk: boolean
  sublettingError?: string
  /** The week (Sun–Sat) has finished: London today is after the week ending. */
  weekEnded: boolean
  /** The board report for the week has been sent: the week is locked. */
  reportSent: boolean
}

export type OverrideInput = {
  access: OverrideAccessInput
  attestationTicked: boolean
  attestationVersion: string
  /** Server-computed total of the week's takings, in pence. */
  figuresTotalPence: number
  exceptions: OverrideException[]
  socialActivityAttested: boolean
  note: string | null
  facts: WeekConfirmationFacts
}

export type OverridePlan = {
  ok: true
  exceptions: OverrideException[]
  assertions: OverrideAssertions
  note: string | null
  attestationVersion: string
  attestationText: string
  figuresTotalPence: number
}

export function planOverride(i: OverrideInput): OverridePlan | Refusal {
  const access = overrideAccess(i.access)
  if (!access.ok) return access
  if (!i.attestationTicked || i.attestationVersion !== OVERRIDE_ATTESTATION_VERSION)
    return { ok: false, error: "Tick the attestation that the figures are as entered before confirming." }
  if (i.facts.reportSent)
    return { ok: false, error: "The board report for this week has been sent, so the week is locked. Nothing was changed." }
  if (i.facts.confirmed && !i.facts.hasActiveOverride)
    return { ok: false, error: "This week is already confirmed (standard confirmation), so it is locked. Nothing was changed." }
  if (i.facts.confirmed && i.facts.hasActiveOverride)
    return { ok: false, error: "This week is already confirmed with exceptions. Only the site manager's own confirmation changes it now." }
  if (!i.facts.weekEnded) return { ok: false, error: "This week hasn't finished yet. Confirm with exceptions once the week has ended." }
  if (!i.facts.figuresPresent) return { ok: false, error: "There are no figures for this week to attest to." }
  if (!i.facts.sublettingOk) return { ok: false, error: i.facts.sublettingError ?? "Enter this week's subletting value before confirming." }
  if (!Number.isSafeInteger(i.figuresTotalPence) || i.figuresTotalPence < 0) return { ok: false, error: "The week's figures could not be totalled." }
  if (i.note && i.note.length > MAX_NOTE_CHARS) return { ok: false, error: `The note is limited to ${MAX_NOTE_CHARS} characters.` }

  let exceptions = [...i.exceptions]
  // An unticked social attestation is recorded as an exception, never forced true.
  if (!i.socialActivityAttested && !exceptions.some((e) => e.type === "SOCIAL_NOT_ATTESTED"))
    exceptions.push({ type: "SOCIAL_NOT_ATTESTED", amountPence: null, note: "Social activity not attested by the COO." })
  if (!exceptions.some((e) => e.type !== "SOCIAL_NOT_ATTESTED"))
    return { ok: false, error: "Record at least one exception for the money (for example RTB not received). It stands in place of the money-collected statement." }
  exceptions = exceptions.map((e) => ({ ...e }))

  return {
    ok: true,
    exceptions,
    assertions: { figuresAsEntered: true, moneyCollected: false, socialActivityAttested: i.socialActivityAttested },
    note: i.note,
    attestationVersion: OVERRIDE_ATTESTATION_VERSION,
    attestationText: OVERRIDE_ATTESTATION_TEXT,
    figuresTotalPence: i.figuresTotalPence,
  }
}

// --- state + flag ---------------------------------------------------------------

export type ActiveOverride = {
  id: number
  siteId: number
  weekEnding: string
  actorName: string
  actorEmail: string
  figuresTotalPence: number
  exceptions: OverrideException[]
  note: string | null
  createdAt: string
}

export type WeekConfirmationState = "unconfirmed" | "confirmed" | "confirmed-with-exceptions"

/** Single place that says what state a site week is in. */
export function weekConfirmationState(i: { confirmed: boolean; activeOverride: ActiveOverride | null }): WeekConfirmationState {
  if (!i.confirmed) return "unconfirmed"
  return i.activeOverride ? "confirmed-with-exceptions" : "confirmed"
}

export const stateLabel = (s: WeekConfirmationState) =>
  s === "confirmed-with-exceptions" ? OVERRIDE_STATE_LABEL : s === "confirmed" ? "Confirmed" : "Not confirmed"

export function exceptionSummary(o: Pick<ActiveOverride, "exceptions">): string {
  return o.exceptions
    .map((e) => `${EXCEPTION_LABEL[e.type]}${e.amountPence != null ? ` ${penceToPounds(e.amountPence)}` : ""}`)
    .join("; ")
}

/**
 * What the weekly close / submissions list shows for a site's confirmation item.
 * A week confirmed with exceptions counts as submitted (it feeds the close and
 * board report) but always carries the flag; it is never chased as unconfirmed.
 */
export function confirmationItemState(i: {
  confirmed: boolean
  takingsSubmitted: boolean
  activeOverride: ActiveOverride | null
  plainDetail: string
}): { submitted: boolean; awaitingConfirmation: boolean; exceptionFlag: boolean; detail: string } {
  const state = weekConfirmationState({ confirmed: i.confirmed, activeOverride: i.activeOverride })
  const valid = i.confirmed && i.takingsSubmitted
  if (state === "confirmed-with-exceptions" && valid && i.activeOverride)
    return {
      submitted: true,
      awaitingConfirmation: false,
      exceptionFlag: true,
      detail: `${OVERRIDE_STATE_LABEL} (${i.activeOverride.actorName}): ${exceptionSummary(i.activeOverride)}`,
    }
  return { submitted: valid, awaitingConfirmation: !valid && i.takingsSubmitted, exceptionFlag: false, detail: i.plainDetail }
}

// --- standard confirmation while an override is active --------------------------

/**
 * The flag clears ONLY on the site manager's own standard confirmation. Anyone
 * else's standard confirmation of an overridden week is refused so the flag
 * can never be cleared by someone other than the manager.
 */
export function decideStandardConfirm(i: {
  activeOverride: ActiveOverride | null
  confirmerIsSiteManager: boolean
}): { ok: true; clearsOverride: boolean } | Refusal {
  if (!i.activeOverride) return { ok: true, clearsOverride: false }
  if (!i.confirmerIsSiteManager)
    return {
      ok: false,
      error: "This week was confirmed with exceptions by the COO. Only the site manager's own confirmation clears the flag.",
    }
  return { ok: true, clearsOverride: true }
}

/** The manager's outstanding "confirm to clear the flag" item (never blocks the close). */
export function flagClearingItem(o: ActiveOverride, siteName: string) {
  return {
    key: `confirm-${o.siteId}`,
    label: `Confirm site week to clear the COO override flag: ${siteName}`,
    detail: `W/E ${ukDate(o.weekEnding)} · ${OVERRIDE_STATE_LABEL} · ${exceptionSummary(o)}`,
    weekEnding: o.weekEnding,
    siteId: o.siteId,
  }
}

// --- audit records --------------------------------------------------------------

export function overrideAuditRecord(o: ActiveOverride & { assertions: OverrideAssertions; attestationVersion: string; siteName: string }) {
  return {
    entity: "confirmation-override" as const,
    entityId: `site-week:${o.siteId}:${o.weekEnding}`,
    action: "confirmed-with-exceptions" as const,
    summary: `${o.actorName} confirmed ${o.siteName} w/e ${ukDate(o.weekEnding)} with exceptions (COO override): ${exceptionSummary(o)}`,
    detail: {
      confirmationKind: "site-week",
      overrideId: o.id,
      siteId: o.siteId,
      siteName: o.siteName,
      weekEnding: o.weekEnding,
      confirmerName: o.actorName,
      confirmerEmail: o.actorEmail,
      confirmedAt: o.createdAt,
      figuresTotalPence: o.figuresTotalPence,
      exceptions: o.exceptions,
      note: o.note,
      assertions: o.assertions,
      attestationVersion: o.attestationVersion,
    },
  }
}

export function clearanceAuditRecord(i: { overrideId: number; siteId: number; siteName: string; weekEnding: string; clearedByName: string; clearedAt: string }) {
  return {
    entity: "confirmation-override" as const,
    entityId: `site-week:${i.siteId}:${i.weekEnding}`,
    action: "override-cleared" as const,
    summary: `${i.clearedByName} confirmed ${i.siteName} w/e ${ukDate(i.weekEnding)}; COO override flag cleared (override #${i.overrideId} kept in history)`,
    detail: { confirmationKind: "site-week", overrideId: i.overrideId, siteId: i.siteId, weekEnding: i.weekEnding, clearedByName: i.clearedByName, clearedAt: i.clearedAt },
  }
}
