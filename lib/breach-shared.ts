// Breach of contract (Luke's design, approved by Martin 21 Dec 2026).
// Pure rules: who may place a breach, the 10% late payment charge, the notice
// text, and how payments are allocated. All money is integer pence.

import { isCeoEmail } from "@/lib/access-types"

export const LATE_CHARGE_PERCENT = 10
export const LATE_CHARGE_COPY = "10% of amount owing"
export const BREACH_REASON_MIN = 10
export const BREACH_TEXT_MAX = 1000

export type BreachRelatesTo = "pay" | "rtb"
export const RELATES_LABEL: Record<BreachRelatesTo, string> = {
  pay: "Pay",
  rtb: "RTB (house rent)",
}

type HrLike = { isOwner?: boolean | null; isHrLead?: boolean | null }

/** HR leads / Cosmin (owners + HR lead). */
export function canPlaceBreach(user: HrLike): boolean {
  return Boolean(user.isOwner || user.isHrLead)
}

export const BREACH_EXCLUDED_REASON = "The CEO is excluded from breach of contract and its chasing."

/** The CEO (Martin) can never be placed in breach or chased for one. */
export function isBreachExcludedEmail(email: string | null | undefined): boolean {
  return Boolean(email && isCeoEmail(email))
}

/** People who may appear in breach lists / be placed in breach. */
export function breachEligible<T extends { barberId: number }>(people: readonly T[], excludedBarberIds: ReadonlySet<number>): T[] {
  return people.filter((p) => !excludedBarberIds.has(p.barberId))
}

/** 10% of the ORIGINAL amount owing, rounded to the nearest penny (half up). */
export function lateCharge(amountOwingPence: number): number {
  return Math.round((amountOwingPence * LATE_CHARGE_PERCENT) / 100)
}

/** Parse "£12.34" / "12.34" / "12" into pence. Null when not a positive amount. */
export function parsePounds(raw: unknown): number | null {
  const s = typeof raw === "string" ? raw.trim().replace(/^£/, "").replace(/,/g, "") : ""
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  const [whole, frac = ""] = s.split(".")
  const pence = Number(whole) * 100 + Number(frac.padEnd(2, "0"))
  return Number.isSafeInteger(pence) && pence > 0 ? pence : null
}

export const fmtPence = (p: number) => `${p < 0 ? "−" : ""}£${(Math.abs(p) / 100).toFixed(2)}`

export type PlaceBreachInput = {
  amountOwingPence: number
  relatesTo: BreachRelatesTo
  periodLabel: string
  weekEnding: string | null
  reason: string
}

export function validatePlaceBreach(raw: {
  amount: unknown
  relatesTo: unknown
  periodLabel: unknown
  weekEnding: unknown
  reason: unknown
}): { ok: true; value: PlaceBreachInput } | { ok: false; error: string } {
  const amountOwingPence = parsePounds(raw.amount)
  if (amountOwingPence == null) return { ok: false, error: "Enter the amount owing in pounds, e.g. 120.00." }
  if (raw.relatesTo !== "pay" && raw.relatesTo !== "rtb") return { ok: false, error: "Choose whether this relates to pay or RTB." }
  const periodLabel = typeof raw.periodLabel === "string" ? raw.periodLabel.trim() : ""
  if (periodLabel.length < 3 || periodLabel.length > 120)
    return { ok: false, error: "Say which week or period it relates to (e.g. w/e 12 Dec 2026)." }
  const we = typeof raw.weekEnding === "string" ? raw.weekEnding.trim() : ""
  if (we && !/^\d{4}-\d{2}-\d{2}$/.test(we)) return { ok: false, error: "Week ending must be a date." }
  const reason = typeof raw.reason === "string" ? raw.reason.trim() : ""
  if (reason.length < BREACH_REASON_MIN) return { ok: false, error: "Give the reason and evidence (at least 10 characters)." }
  if (reason.length > BREACH_TEXT_MAX) return { ok: false, error: `Keep the reason under ${BREACH_TEXT_MAX} characters.` }
  return { ok: true, value: { amountOwingPence, relatesTo: raw.relatesTo, periodLabel, weekEnding: we || null, reason } }
}

export function validateBreachPayment(raw: { amount: unknown; paidOn: unknown; note: unknown }, today: string):
  | { ok: true; value: { amountPence: number; paidOn: string; note: string | null } }
  | { ok: false; error: string } {
  const amountPence = parsePounds(raw.amount)
  if (amountPence == null) return { ok: false, error: "Enter the amount paid in pounds." }
  const paidOn = typeof raw.paidOn === "string" ? raw.paidOn.trim() : ""
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return { ok: false, error: "Enter the date it was paid." }
  if (paidOn > today) return { ok: false, error: "The payment date can't be in the future." }
  const note = typeof raw.note === "string" ? raw.note.trim().slice(0, BREACH_TEXT_MAX) : ""
  return { ok: true, value: { amountPence, paidOn, note: note || null } }
}

export function noticeRef(barberId: number, placedOn: string, seq: number): string {
  return `BOC-${placedOn.replace(/-/g, "")}-${barberId}-${seq}`
}

export function breachNoticeText(n: {
  ref: string
  personName: string
  placedOn: string
  placedByName: string
  relatesTo: BreachRelatesTo
  periodLabel: string
  amountOwingPence: number
  reason: string
  /** Contract-based charge; omitted = app default (10% of amount owing). */
  charge?: { pence: number; label: string }
}): string {
  const charge = n.charge?.pence ?? lateCharge(n.amountOwingPence)
  const chargeCopy = n.charge?.label ?? LATE_CHARGE_COPY
  return [
    `BREACH OF CONTRACT NOTICE`,
    `Reference: ${n.ref}`,
    `Date: ${n.placedOn}`,
    `To: ${n.personName}`,
    `From: Less Than Zero Barbers (issued by ${n.placedByName})`,
    ``,
    `You confirmed that ${n.relatesTo === "rtb" ? "RTB (house rent)" : "pay"} was due for ${n.periodLabel}, but the money has not been paid over. This is a breach of your contract.`,
    ``,
    `Amount owing: ${fmtPence(n.amountOwingPence)}`,
    `Late payment charge (${chargeCopy}): ${fmtPence(charge)}`,
    `Total outstanding: ${fmtPence(n.amountOwingPence + charge)}`,
    ``,
    `Reason / evidence: ${n.reason}`,
    ``,
    `Part payments reduce the outstanding balance. The late payment charge is fixed at placement (${chargeCopy}) and does not change with part payments. Any overpayment is held as a credit against your other outstanding breaches, oldest first. This breach is cleared only when its balance reaches £0.00.`,
  ].join("\n")
}

// ---- Allocation --------------------------------------------------------------

export type BreachRecord = {
  id: number
  barberId: number
  amountOwingPence: number
  chargePence: number
  placedAt: string
}

export type BreachPaymentRecord = {
  id: number
  barberId: number
  /** The breach the payment was recorded against. */
  breachId: number
  amountPence: number
  paidOn: string
  recordedAt: string
}

export type Allocation = { paymentId: number; breachId: number; amountPence: number; viaCredit: boolean }

export type BreachBalance = {
  id: number
  amountOwingPence: number
  chargePence: number
  totalPence: number
  paidPence: number
  balancePence: number
  cleared: boolean
  /** paidOn of the payment that brought the balance to zero. */
  clearedOn: string | null
  allocations: Allocation[]
}

export type PersonBreachLedger = {
  breaches: BreachBalance[]
  allocations: Allocation[]
  /** Overpayment not yet applied to any breach. */
  creditPence: number
  outstandingPence: number
}

/**
 * Deterministic chronological allocation for ONE person:
 *  1. A payment goes to its own breach up to that breach's balance.
 *  2. Any excess goes to the person's other outstanding breaches, oldest first.
 *  3. Anything left is held as credit and applied, oldest breach first, as soon
 *     as a later breach is placed.
 * The charge is always 10% of the original amount owing — payments never change it.
 */
export function allocateBreaches(breaches: readonly BreachRecord[], payments: readonly BreachPaymentRecord[]): PersonBreachLedger {
  const ordered = [...breaches].sort((a, b) => a.placedAt.localeCompare(b.placedAt) || a.id - b.id)
  const state = new Map<number, BreachBalance>(
    ordered.map((b) => [
      b.id,
      {
        id: b.id,
        amountOwingPence: b.amountOwingPence,
        chargePence: b.chargePence,
        totalPence: b.amountOwingPence + b.chargePence,
        paidPence: 0,
        balancePence: b.amountOwingPence + b.chargePence,
        cleared: false,
        clearedOn: null,
        allocations: [],
      },
    ]),
  )
  const allocations: Allocation[] = []
  const credit: { paymentId: number; amountPence: number; paidOn: string }[] = []
  const placedSoFar: BreachBalance[] = []

  const apply = (b: BreachBalance, paymentId: number, amount: number, paidOn: string, viaCredit: boolean) => {
    const take = Math.min(amount, b.balancePence)
    if (take <= 0) return 0
    b.paidPence += take
    b.balancePence -= take
    const a = { paymentId, breachId: b.id, amountPence: take, viaCredit }
    b.allocations.push(a)
    allocations.push(a)
    if (b.balancePence === 0) {
      b.cleared = true
      b.clearedOn = paidOn
    }
    return take
  }

  const drainCredit = () => {
    for (const b of placedSoFar) {
      while (b.balancePence > 0 && credit.length) {
        const c = credit[0]
        c.amountPence -= apply(b, c.paymentId, c.amountPence, c.paidOn, true)
        if (c.amountPence === 0) credit.shift()
      }
    }
  }

  type Ev = { at: string; order: number; kind: "breach"; b: BreachRecord } | { at: string; order: number; kind: "payment"; p: BreachPaymentRecord }
  const events: Ev[] = [
    ...ordered.map((b) => ({ at: b.placedAt, order: 0, kind: "breach" as const, b })),
    ...[...payments]
      .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id - b.id)
      .map((p) => ({ at: p.recordedAt, order: 1, kind: "payment" as const, p })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order)

  for (const ev of events) {
    if (ev.kind === "breach") {
      placedSoFar.push(state.get(ev.b.id)!)
      drainCredit()
      continue
    }
    const p = ev.p
    let left = p.amountPence
    const own = state.get(p.breachId)
    if (own) left -= apply(own, p.id, left, p.paidOn, false)
    for (const b of placedSoFar) {
      if (left <= 0) break
      if (b.id !== p.breachId) left -= apply(b, p.id, left, p.paidOn, false)
    }
    if (left > 0) credit.push({ paymentId: p.id, amountPence: left, paidOn: p.paidOn })
  }

  const list = ordered.map((b) => state.get(b.id)!)
  return {
    breaches: list,
    allocations,
    creditPence: credit.reduce((n, c) => n + c.amountPence, 0),
    outstandingPence: list.reduce((n, b) => n + b.balancePence, 0),
  }
}
