// Client-safe compliance labels and helpers (stages 08/09).

export const ISSUE_KINDS = {
  "below-minimum": { label: "Below minimum wage", severity: "high" },
  "wage-unpriced": { label: "Wage can't be calculated", severity: "high" },
  "wage-owed": { label: "Wage owed", severity: "high" },
  "late-payment": { label: "Wage paid late", severity: "high" },
  "missed-break": { label: "Break not taken", severity: "medium" },
  "young-worker-hours": { label: "Under-18 working-time limit", severity: "high" },
  "hours-missing": { label: "Hours not confirmed", severity: "medium" },
  "declaration-missing": { label: "Declaration not submitted", severity: "medium" },
  "declaration-mismatch": { label: "Manager and apprentice disagree", severity: "high" },
  "declaration-concern": { label: "Declaration needs review", severity: "high" },
  "cash-unconfirmed": { label: "Cash receipt not confirmed", severity: "medium" },
  "cash-disputed": { label: "Cash payment disputed", severity: "high" },
  "missing-data": { label: "Missing pay details", severity: "medium" },
  "rate-change-due": { label: "Minimum-wage band change coming", severity: "low" },
  "sickness-unconfirmed": { label: "Sickness not confirmed", severity: "medium" },
  "fit-note-missing": { label: "Fit note missing", severity: "medium" },
  "ssp-zero": { label: "Sick working day paid £0 SSP", severity: "high" },
  "pay-lines-mismatch": { label: "Pay lines don't add up", severity: "high" },
  "holiday-overdrawn": { label: "Holiday balance overdrawn", severity: "high" },
  "holiday-pattern-missing": { label: "Contracted days/hours missing", severity: "medium" },
  "holiday-unapproved": { label: "Holiday not approved", severity: "medium" },
  "holiday-at-risk": { label: "Holiday will be lost at year end", severity: "medium" },
  "holiday-unpaid": { label: "Holiday taken but not paid", severity: "high" },
  "payslip-manager-unconfirmed": { label: "Payslip payment not confirmed by manager", severity: "medium" },
  "payslip-individual-unconfirmed": { label: "Payslip receipt not confirmed", severity: "medium" },
  "payslip-unable-to-confirm": { label: "Payslip unable to confirm", severity: "high" },
  manual: { label: "Raised by HR", severity: "medium" },
} as const

export type IssueKind = keyof typeof ISSUE_KINDS
export type IssueSeverity = "high" | "medium" | "low"
export type IssueStatus = "open" | "resolved" | "dismissed"

export function issueLabel(kind: string): string {
  return (ISSUE_KINDS as Record<string, { label: string }>)[kind]?.label ?? kind
}

export type ComplianceIssue = {
  id: number
  barberId: number
  barberName: string
  siteName: string
  weekEnding: string | null
  kind: string
  severity: IssueSeverity
  title: string
  detail: string | null
  dueDate: string | null
  status: IssueStatus
  resolutionNote: string | null
  resolvedByName: string | null
  resolvedAt: string | null
  createdAt: string
  closureRequestedByName: string | null
  closureRequestedAt: string | null
  closureReason: string | null
  closureOutcome: string | null
}

/**
 * Issues about money owed. They close automatically when a payment clears
 * the balance; closing one by hand while money is still owed needs a reason
 * AND a second HR approver (never the person who asked).
 */
export const MONEY_KINDS = ["wage-owed", "wage-unpriced", "below-minimum"] as const
export function isMoneyKind(kind: string): boolean {
  return (MONEY_KINDS as readonly string[]).includes(kind)
}

/** Every automated finding is a prompt for a person to check, never a verdict. */
export const REVIEW_REQUIRED_NOTE =
  "Review required — this is an automated check, not a legal finding. HR must confirm the facts before acting."

/** Cash should be confirmed by the apprentice within this many days. */
export const CASH_CONFIRM_DAYS = 3
/** Hours should be confirmed within this many days of the week ending. */
export const HOURS_CONFIRM_DAYS = 2
/** Open high-severity issues escalate to HR after this many days. */
export const ESCALATE_AFTER_DAYS = 2
/** Advance warnings before someone moves to a new minimum-wage band. */
export const RATE_CHANGE_ALERT_DAYS = [30, 7] as const
