// Client-safe wage-record types and rules.
import type { MinWageBand } from "@/lib/pay-shared"

/** Wages are due this many days after the week ends (the following Saturday). */
export const WAGE_DUE_AFTER_DAYS = 7

export type WageLine = {
  date: string
  kind: "worked" | "holiday"
  paidMins: number
  hourlyRate: number | null
  amount: number | null
  band: MinWageBand | null
  minimumRate: number | null
  below: boolean
}

export type WagePayment = {
  id: number
  amount: number
  paidOn: string
  method: "bank" | "cash"
  bankReference: string | null
  note: string | null
  recordedByName: string
  createdAt: string
}

export type WageStatus = "unpriced" | "due" | "overdue" | "part-paid" | "paid" | "overpaid"

export type WageView = {
  id: number
  barberId: number
  weekEnding: string
  paidMins: number
  grossPay: number | null
  lines: WageLine[]
  issues: string[]
  belowMinimum: boolean
  dueDate: string
  calculatedAt: string
  paidTotal: number
  balance: number | null
  payments: WagePayment[]
  /** False when HR has reopened the hours since this was calculated. */
  hoursConfirmed: boolean
  status: WageStatus
}

export function wageStatus(w: {
  grossPay: number | null
  paidTotal: number
  balance: number | null
  dueDate: string
  today: string
}): WageStatus {
  if (w.grossPay == null || w.balance == null) return "unpriced"
  if (w.balance < -0.004) return "overpaid"
  if (w.balance <= 0.004) return "paid"
  if (w.today > w.dueDate) return "overdue"
  return w.paidTotal > 0 ? "part-paid" : "due"
}

export const WAGE_STATUS_LABEL: Record<WageStatus, string> = {
  unpriced: "Can't calculate",
  due: "Due",
  overdue: "Overdue",
  "part-paid": "Part paid",
  paid: "Paid",
  overpaid: "Overpaid",
}

/** Payments can be removed only shortly after they are recorded (to fix typos). */
export const PAYMENT_CORRECTION_WINDOW_MS = 24 * 60 * 60 * 1000
