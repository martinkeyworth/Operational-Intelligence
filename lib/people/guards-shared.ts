// P0 guards: statutory rule lock, referral bonus, access hygiene, posting dedupe.

import { stateAsOf, eventsFor } from "./lifecycle-shared"
import { directReportsAsOf } from "./access-shared"
import {
  daysBetween,
  type ISODate,
  type InstructionRecord,
  type LedgerEntry,
  type LedgerKind,
  type LifecycleState,
  type PeopleData,
  type Referral,
  type RuleKind,
  type RuleVersion,
  type Viewer,
} from "./types"

// --- Statutory rule lock --------------------------------------------------------

/** The approved version in force on a date (latest effectiveFrom, then highest version). */
export function ruleInForce(versions: readonly RuleVersion[], kind: RuleKind, date: ISODate): RuleVersion | null {
  let best: RuleVersion | null = null
  for (const v of versions) {
    if (v.kind !== kind || v.status !== "approved" || v.effectiveFrom > date) continue
    if (!best || v.effectiveFrom > best.effectiveFrom || (v.effectiveFrom === best.effectiveFrom && v.version > best.version)) best = v
  }
  return best
}

/** Rule versions used by an approved payroll period are locked for ever. */
export function lockedRuleIds(instructions: readonly InstructionRecord[]): Set<string> {
  return new Set(instructions.filter((i) => i.status === "approved").flatMap((i) => i.ruleVersionIds))
}

/** Editing a rule version in place. Approved versions never change; locked ones least of all. */
export function ruleEditBlock(version: RuleVersion, instructions: readonly InstructionRecord[], editor: Viewer | null): string | null {
  if (lockedRuleIds(instructions).has(version.id))
    return `Locked: ${version.kind} v${version.version} was used in an approved payroll period. Propose a correction as a new version instead.`
  if (version.status === "approved") return "Approved rule versions can't be edited. Propose a new version instead."
  if (!editor?.isHr) return "Only HR can edit a proposed rule."
  return null
}

export function proposeCorrection(
  versions: readonly RuleVersion[],
  base: RuleVersion,
  input: { values: Record<string, number>; effectiveFrom: ISODate; proposedBy: string; via: "hr" | "watcher" },
  id: string,
): RuleVersion {
  const next = Math.max(...versions.filter((v) => v.kind === base.kind).map((v) => v.version)) + 1
  return {
    id,
    kind: base.kind,
    version: next,
    effectiveFrom: input.effectiveFrom,
    values: input.values,
    status: "proposed",
    proposedBy: input.proposedBy,
    proposedVia: input.via,
    approvedBy: null,
    supersedes: base.id,
  }
}

/** Approve a proposed version. Watchers propose only; never retroactive into an approved period. */
export function ruleApprovalBlock(
  version: RuleVersion,
  approver: Viewer | null,
  actorKind: "hr" | "watcher",
  instructions: readonly InstructionRecord[],
): string | null {
  if (actorKind === "watcher") return "Automation can only propose rule changes. HR must approve."
  if (!approver?.isHr) return "Only HR can approve a rule change."
  if (version.status !== "proposed") return "Only a proposed version can be approved."
  const lastApproved = instructions
    .filter((i) => i.status === "approved" && i.ruleVersionIds.some((r) => r.startsWith(`${version.kind}-`)))
    .map((i) => i.periodEnd)
    .sort()
    .pop()
  if (lastApproved && version.effectiveFrom <= lastApproved)
    return `Would change payroll already approved through ${lastApproved}. Set the effective date after that.`
  return null
}

// --- Referral bonus --------------------------------------------------------------

export const REFERRAL_CLAWBACK_DAYS = 90

export function referralCreateBlock(referrals: readonly Referral[], input: { referrerId: string; referredId: string }): string | null {
  if (input.referrerId === input.referredId) return "You can't refer yourself."
  if (referrals.some((r) => r.referredId === input.referredId && r.status !== "rejected"))
    return "This person already has a referral. Only one bonus per referred person."
  return null
}

function passedProbation(data: PeopleData, personId: string): ISODate | null {
  const st = eventsFor(data.lifecycle, personId).pop()
  if (!st) return null
  const t = data.onboarding.find((x) => x.personId === personId && x.episode === st.episode && x.key === "probation-review")
  return t?.doneOn && t.outcome === "passed" ? t.doneOn : null
}

export function referralEligibility(data: PeopleData, referral: Referral, today: ISODate): { eligible: boolean; reason: string } {
  if (referral.referrerId === referral.referredId) return { eligible: false, reason: "Self-referral" }
  const passed = passedProbation(data, referral.referredId)
  if (!passed) return { eligible: false, reason: "Referred person hasn't passed probation yet" }
  const referred = stateAsOf(data.lifecycle, referral.referredId, today)?.state
  if (referred !== "active") return { eligible: false, reason: `Referred person is ${referred ?? "not on record"}` }
  const referrer = stateAsOf(data.lifecycle, referral.referrerId, today)?.state
  if (referrer !== "active") return { eligible: false, reason: "Referrer is no longer active" }
  return { eligible: true, reason: `Passed probation on ${passed}` }
}

export function referralApprovalBlock(data: PeopleData, referral: Referral, approver: Viewer | null, today: ISODate): string | null {
  if (!approver?.isHr) return "Only HR can approve a referral bonus."
  if (approver.personId === referral.referrerId) return "You can't approve your own referral bonus."
  if (referral.status !== "pending") return `Already ${referral.status}.`
  const e = referralEligibility(data, referral, today)
  return e.eligible ? null : `Not eligible: ${e.reason}.`
}

/** Paid, and the referred person left within the clawback window. */
export function clawbackDue(data: PeopleData, referral: Referral): boolean {
  if (referral.status !== "paid" || !referral.paidOn) return false
  const left = eventsFor(data.lifecycle, referral.referredId).find((e) => e.to === "leaver" && e.effectiveDate >= referral.paidOn!)
  return !!left && daysBetween(referral.paidOn, left.effectiveDate) <= REFERRAL_CLAWBACK_DAYS
}

// --- Access hygiene ---------------------------------------------------------------

export type HygieneFinding = {
  kind: "leaver-active-access" | "suspended-active-access" | "alumni-active-access" | "shared-account" | "manager-out-of-scope" | "stale-sessions"
  accountId: string
  personIds: string[]
  detail: string
}

const CLOSED: LifecycleState[] = ["leaver", "alumni"]

export function hygieneFindings(data: PeopleData, today: ISODate): HygieneFinding[] {
  const out: HygieneFinding[] = []
  for (const a of data.accounts) {
    if (a.personIds.length > 1)
      out.push({ kind: "shared-account", accountId: a.id, personIds: a.personIds, detail: `${a.email} is used by ${a.personIds.length} people. Every person needs their own login.` })
    for (const pid of a.personIds) {
      const st = stateAsOf(data.lifecycle, pid, today)?.state
      if (!st) continue
      const live = a.active && !a.suspended
      if (st === "suspended" && live) out.push({ kind: "suspended-active-access", accountId: a.id, personIds: [pid], detail: "Suspended but the login still works" })
      if (CLOSED.includes(st) && live)
        out.push({ kind: st === "leaver" ? "leaver-active-access" : "alumni-active-access", accountId: a.id, personIds: [pid], detail: `${st === "leaver" ? "Left" : "Alumni"} but the login still works` })
      if ((st === "suspended" || CLOSED.includes(st)) && !live && a.sessions > 0)
        out.push({ kind: "stale-sessions", accountId: a.id, personIds: [pid], detail: `${a.sessions} session(s) still open on a blocked login` })
    }
    if (a.grantedPersonIds.length) {
      const owner = a.personIds[0]
      const scope = owner ? new Set(directReportsAsOf(data, owner, today)) : new Set<string>()
      const extra = a.role === "hr" ? [] : a.grantedPersonIds.filter((p) => !scope.has(p))
      if (extra.length)
        out.push({ kind: "manager-out-of-scope", accountId: a.id, personIds: extra, detail: `Has access to ${extra.length} person(s) who aren't their current direct reports` })
    }
  }
  return out
}

/** What must happen when someone is suspended, leaves, or changes manager. */
export function revocationPlan(to: LifecycleState | "manager-change"): { automatic: string[]; manual: string[] } {
  if (to === "manager-change")
    return { automatic: ["Manager scope follows the effective-dated manager history: the old manager loses access on the effective date"], manual: [] }
  if (to === "suspended" || to === "leaver")
    return {
      automatic: ["Mark the app login suspended (suspended_at)", "Delete every open app session", "Deactivate the barber record"],
      manual: [
        "Suspend the Google Workspace account (admin.google.com) — not automated",
        "Remove from Booksy staff — not automated",
        "Collect keys / change any shared till PIN — not automated",
      ],
    }
  return { automatic: [], manual: [] }
}

// --- Posting dedupe ------------------------------------------------------------------

export function idempotencyKey(kind: LedgerKind, parts: (string | number)[]): string {
  return [kind, ...parts].join(":")
}

/** Post once per key. A retry, double-click or re-import returns the original record. */
export function postOnce(
  ledger: readonly LedgerEntry[],
  kind: LedgerKind,
  key: string,
  newRecordId: string,
  at: string,
): { ledger: LedgerEntry[]; entry: LedgerEntry; created: boolean } {
  const existing = ledger.find((e) => e.kind === kind && e.key === key)
  if (existing) return { ledger: [...ledger], entry: existing, created: false }
  const entry: LedgerEntry = { kind, key, recordId: newRecordId, at }
  return { ledger: [...ledger, entry], entry, created: true }
}
