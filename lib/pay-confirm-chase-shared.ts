/**
 * 24-hour chase for outstanding individual pay confirmations (Martin, 24 Dec 2026).
 *
 * While a person has finished, in-scope pay weeks that are theirs to confirm,
 * the app chases THAT person once every 24 hours (one chase per UK day, at the
 * daily 09:00 UK run) until every outstanding week is confirmed or disputed.
 * The chase stops the moment nothing is outstanding: each run recomputes the
 * outstanding weeks from the live confirmations, so there is no stored state to
 * clear.
 *
 * - Everyone with outstanding own confirmations is in scope, not a named person.
 * - To the individual only (their own login email). Never Martin. No Cc/Bcc.
 *   Leader oversight stays the existing /pay-oversight pattern for Luke/Cosmin.
 * - From "LTZ HR", Reply-To HR@.
 * - Any earlier contact counts as that day's chase: an app chase, an owner-sent
 *   request, or a request sent outside the app and logged on the person.
 */
import { HR_FROM, HR_REPLY_TO } from "@/lib/hr-sender-shared"
import { PAY_CONFIRM_REQUEST_URL, requestWeeks, weekLabel } from "@/lib/pay-confirm-request-shared"
import type { PayWeekRow } from "@/lib/pay-oversight-shared"

export const PAY_CONFIRM_CHASE_KIND = "pay-confirm-chase"
export const PAY_CONFIRM_CHASE_RULE = "pay-confirm-24h-chase/2026-12-24"
export const PAY_CONFIRM_CHASE_INTERVAL_HOURS = 24
/** Audit row written against the person for every chase the app sends. */
export const CHASE_AUDIT_ENTITY = "pay-confirmation-request"
export const CHASE_AUDIT_ACTION = "chase-sent"

const CEO_EMAIL = "martin@lessthanzerobarbers.com"

export type PriorContactSource = "app-chase" | "app-request" | "external"
export type PriorContact = { barberId: number; at: string; source: PriorContactSource }

export type ChasePerson = {
  barberId: number
  name: string
  loginEmail: string | null
  weeks: readonly PayWeekRow[]
}

export type ChaseDecision =
  | "send"
  | "already-chased-today"
  | "no-login-email"
  | "ceo-excluded"

export type ChasePlanRow = {
  barberId: number
  name: string
  to: string | null
  weeks: string[]
  decision: ChaseDecision
  lastContactAt: string | null
  lastContactSource: PriorContactSource | null
  /** 1 = first app chase after the last contact sequence began, etc. */
  chaseNumber: number
}

/** UK calendar date (YYYY-MM-DD) of an instant. */
export function londonDate(at: Date): string {
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at)
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? ""
  return `${get("year")}-${get("month")}-${get("day")}`
}

/**
 * Due when the person has had no contact yet today (UK date). With the job
 * running once a day at 09:00 UK this is one chase every 24 hours; a manual
 * or external contact earlier in the day counts as that day's chase.
 */
export function isChaseDue(lastContactAt: string | null, now: Date): boolean {
  if (!lastContactAt) return true
  return londonDate(new Date(lastContactAt)) < londonDate(now)
}

export function planPayConfirmChases(input: {
  people: readonly ChasePerson[]
  prior: readonly PriorContact[]
  now: Date
}): ChasePlanRow[] {
  const out: ChasePlanRow[] = []
  for (const p of input.people) {
    const weeks = requestWeeks(p.weeks)
    if (weeks.length === 0) continue
    const mine = input.prior
      .filter((c) => c.barberId === p.barberId)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    const last = mine[0] ?? null
    const to = p.loginEmail?.trim() || null
    const appChases = mine.filter((c) => c.source === "app-chase").length
    let decision: ChaseDecision
    if (!to || !to.includes("@")) decision = "no-login-email"
    else if (to.toLowerCase() === CEO_EMAIL) decision = "ceo-excluded"
    else if (!isChaseDue(last?.at ?? null, input.now)) decision = "already-chased-today"
    else decision = "send"
    out.push({
      barberId: p.barberId,
      name: p.name,
      to,
      weeks,
      decision,
      lastContactAt: last?.at ?? null,
      lastContactSource: last?.source ?? null,
      chaseNumber: appChases + 1,
    })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")

export function buildPayConfirmChaseEmail(name: string, weeks: readonly string[]) {
  const count = weeks.length
  const subject = `Reminder: please confirm your pay — ${count} ${count === 1 ? "week" : "weeks"} outstanding`
  const first = escapeHtml(name.split(/\s+/)[0] || name)
  const list = weeks.map((w) => `<li>Week ending ${escapeHtml(weekLabel(w))}</li>`).join("")
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#111">
<p>Hi ${first},</p>
<p>This is your daily reminder. You still have ${count} pay ${count === 1 ? "week" : "weeks"} waiting for your confirmation:</p>
<ul>${list}</ul>
<p><strong>You must sign in and confirm these yourself. Nobody can do it for you.</strong></p>
<p>Each week has two options: <strong>Confirm pay correct</strong> or <strong>Raise dispute</strong>. If anything looks wrong, raise a dispute and say why.</p>
<p><a href="${PAY_CONFIRM_REQUEST_URL}">Open your pay confirmations</a> (${PAY_CONFIRM_REQUEST_URL})</p>
<p>You will get this reminder every ${PAY_CONFIRM_CHASE_INTERVAL_HOURS} hours until every week is confirmed or disputed. It stops as soon as you have done them all.</p>
<p>Questions? Reply to this email and it will reach HR.</p>
<p>Thanks,<br/>LTZ HR</p>
</div>`
  return { subject, html, from: HR_FROM, replyTo: HR_REPLY_TO }
}
