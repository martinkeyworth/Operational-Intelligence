// Item 2: weekly apprentice close checklist. Pure, client-safe, tested.

export type CloseOwner = "manager" | "apprentice" | "hr"
export type CloseItemKey =
  | "hours"
  | "sickness"
  | "holiday"
  | "wages"
  | "payment"
  | "managerDeclaration"
  | "apprenticeDeclaration"
  | "receipt"

export type CloseItem = {
  key: CloseItemKey
  label: string
  owner: CloseOwner
  /** done = satisfied; na = not applicable this week; missing = blocks the close. */
  state: "done" | "na" | "missing"
  detail: string
  dueOn: string
}

export type WeekFacts = {
  weekEnding: string
  hoursStatus: "draft" | "confirmed" | null
  sicknessDays: number
  sicknessUnconfirmed: number
  holidayPending: number
  wageCalculated: boolean
  grossPay: number | null
  paid: number
  cashPayments: number
  cashUnreceived: number
  disputed: number
  managerDeclared: boolean
  apprenticeDeclared: boolean
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Due dates follow the existing rules: hours/declarations by Monday, pay by week end + 7. */
export function buildChecklist(f: WeekFacts): CloseItem[] {
  const w = f.weekEnding
  const monday = addDays(w, 2)
  const payDue = addDays(w, 7)
  const owed = f.grossPay == null ? null : Math.round((f.grossPay - f.paid) * 100) / 100
  const item = (
    key: CloseItemKey,
    label: string,
    owner: CloseOwner,
    state: CloseItem["state"],
    detail: string,
    dueOn: string,
  ): CloseItem => ({ key, label, owner, state, detail, dueOn })
  return [
    item("hours", "Hours confirmed", "manager", f.hoursStatus === "confirmed" ? "done" : "missing",
      f.hoursStatus === "confirmed" ? "Confirmed" : f.hoursStatus === "draft" ? "Entered, not confirmed" : "Not entered", monday),
    item("sickness", "Sickness / SSP recorded", "manager",
      f.sicknessDays === 0 ? "na" : f.sicknessUnconfirmed === 0 ? "done" : "missing",
      f.sicknessDays === 0 ? "No sickness this week" : `${f.sicknessUnconfirmed} of ${f.sicknessDays} absence(s) not confirmed`, monday),
    item("holiday", "Holiday decided", "manager", f.holidayPending === 0 ? "done" : "missing",
      f.holidayPending === 0 ? "Nothing pending" : `${f.holidayPending} request(s) still pending`, monday),
    item("wages", "Wages calculated", "hr", f.wageCalculated ? "done" : "missing",
      f.wageCalculated ? `Gross £${(f.grossPay ?? 0).toFixed(2)}` : "Not calculated", payDue),
    item("payment", "Payment recorded", "hr",
      owed == null ? "missing" : owed <= 0 ? "done" : "missing",
      owed == null ? "No wage record" : owed <= 0 ? `Paid £${f.paid.toFixed(2)}` : `£${owed.toFixed(2)} still owed`, payDue),
    item("managerDeclaration", "Manager declaration", "manager", f.managerDeclared ? "done" : "missing",
      f.managerDeclared ? "Submitted" : "Not submitted", monday),
    item("apprenticeDeclaration", "Apprentice declaration", "apprentice", f.apprenticeDeclared ? "done" : "missing",
      f.apprenticeDeclared ? "Submitted" : "Not submitted", monday),
    item("receipt", "Receipt confirmed", "apprentice",
      f.cashPayments === 0 ? "na" : f.cashUnreceived === 0 && f.disputed === 0 ? "done" : "missing",
      f.cashPayments === 0 ? "No cash payments"
        : f.disputed > 0 ? `${f.disputed} payment(s) disputed` : `${f.cashUnreceived} cash payment(s) not confirmed`, payDue),
  ]
}

export const missingItems = (items: CloseItem[]) => items.filter((i) => i.state === "missing")

/**
 * Close is blocked while anything is missing, unless HR overrides with a
 * reason (audited). Only HR may close at all.
 */
export function closeBlock(input: {
  items: CloseItem[]
  isHr: boolean
  overrideReason: string | null
  alreadyClosed: boolean
}): string | null {
  if (!input.isHr) return "Only HR can close an apprentice week."
  if (input.alreadyClosed) return "This week is already closed."
  const missing = missingItems(input.items)
  if (missing.length === 0) return null
  const reason = (input.overrideReason ?? "").trim()
  if (reason.length >= 10) return null
  return `Can't close: ${missing.map((m) => m.label).join(", ")} outstanding. HR can override with a reason (at least 10 characters).`
}

/** Chase level per missing item: due -> chase the owner; 3+ days late -> escalate to HR. */
export function closeChase(item: CloseItem, today: string): "none" | "chase" | "escalate" {
  if (item.state !== "missing" || today < item.dueOn) return "none"
  return today >= addDays(item.dueOn, 3) ? "escalate" : "chase"
}
