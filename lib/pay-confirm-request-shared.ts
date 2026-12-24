import { myPayWeeksToConfirm, type PayWeekRow } from "@/lib/pay-oversight-shared"

export const PAY_CONFIRM_REQUEST_KIND = "pay-confirmation-request"
export const PAY_CONFIRM_REQUEST_URL = "https://v0-operational-intelligence-platfor-three.vercel.app/me"

/**
 * Weeks to list in the request: the same set the person sees on /me and HR sees
 * as "individual outstanding" on /pay-oversight — finished, in-scope weeks whose
 * individual side is still missing. Disputed and confirmed weeks are excluded.
 */
export function requestWeeks(weeks: readonly PayWeekRow[]): string[] {
  return myPayWeeksToConfirm(weeks).outstanding.map((w) => w.weekEnding)
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split("@")
  if (!local || !domain) return "***"
  const keep = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2)
  return `${keep}${"*".repeat(Math.max(3, local.length - keep.length))}@${domain}`
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")

export function weekLabel(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/London",
  })
}

export function buildPayConfirmRequestEmail(name: string, weeks: readonly string[]) {
  const count = weeks.length
  const subject = `Please confirm your pay — ${count} ${count === 1 ? "week" : "weeks"} outstanding`
  const first = escapeHtml(name.split(/\s+/)[0] || name)
  const list = weeks.map((w) => `<li>Week ending ${escapeHtml(weekLabel(w))}</li>`).join("")
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#111">
<p>Hi ${first},</p>
<p>You have ${count} pay ${count === 1 ? "week" : "weeks"} waiting for your confirmation:</p>
<ul>${list}</ul>
<p><strong>You must sign in and confirm these yourself. Nobody can do it for you.</strong></p>
<p>Each week has two options: <strong>Confirm pay correct</strong> or <strong>Raise dispute</strong>. If anything looks wrong, raise a dispute and say why.</p>
<p><a href="${PAY_CONFIRM_REQUEST_URL}">Open your pay confirmations</a> (${PAY_CONFIRM_REQUEST_URL})</p>
<p>Thanks,<br/>Less Than Zero Barbers</p>
</div>`
  return { subject, html }
}

export type RequestPlan =
  | { ok: true; to: string; subject: string; html: string; weeks: string[] }
  | { ok: false; error: string }

/** Decides whether a request may go out. One recipient only: the person's own login email. */
export function planPayConfirmRequest(input: {
  isOwner: boolean
  person: { name: string; loginEmail: string | null } | null
  weeks: readonly PayWeekRow[]
}): RequestPlan {
  if (!input.isOwner) return { ok: false, error: "Only owners can send pay-confirmation requests." }
  if (!input.person) return { ok: false, error: "Person not found." }
  const to = input.person.loginEmail?.trim()
  if (!to || !to.includes("@")) return { ok: false, error: "This person has no app login email." }
  const weeks = requestWeeks(input.weeks)
  if (weeks.length === 0) return { ok: false, error: "No individual pay confirmations are outstanding." }
  return { ok: true, to, weeks, ...buildPayConfirmRequestEmail(input.person.name, weeks) }
}

export type RequestResult =
  | { ok: true; emailLogId: number | null; recipient: string; maskedRecipient: string; weeks: string[] }
  | { ok: false; error: string; emailLogId?: number | null }

export type RequestDeps = {
  isOwner: boolean
  loadPerson: () => Promise<{ name: string; loginEmail: string | null } | null>
  loadWeeks: () => Promise<readonly PayWeekRow[]>
  send: (msg: { to: string; subject: string; html: string; kind: string }) => Promise<{ ok: boolean; error?: string }>
  latestLogId: (to: string, subject: string) => Promise<number | null>
}

/** Sends at most one email, to the person's own login address. */
export async function runPayConfirmRequest(deps: RequestDeps): Promise<RequestResult> {
  if (!deps.isOwner) return { ok: false, error: "Only owners can send pay-confirmation requests." }
  const [person, weeks] = await Promise.all([deps.loadPerson(), deps.loadWeeks()])
  const plan = planPayConfirmRequest({ isOwner: deps.isOwner, person, weeks })
  if (!plan.ok) return plan
  const res = await deps.send({ to: plan.to, subject: plan.subject, html: plan.html, kind: PAY_CONFIRM_REQUEST_KIND })
  const emailLogId = await deps.latestLogId(plan.to, plan.subject)
  if (!res.ok) return { ok: false, error: res.error ?? "Send failed.", emailLogId }
  return { ok: true, emailLogId, recipient: plan.to, maskedRecipient: maskEmail(plan.to), weeks: plan.weeks }
}

/*
 * Requests sent outside the app (e.g. from the HR@ mailbox) are logged in the
 * append-only hr_audit_log, never in email_log, so email_log stays a true
 * record of what the app itself sent.
 */
export const EXTERNAL_REQUEST_ENTITY = "pay-confirmation-request"
export const EXTERNAL_REQUEST_ACTION = "logged-external"
export const EXTERNAL_NOTE_MIN = 5
export const EXTERNAL_NOTE_MAX = 500

export type RequestHistoryEntry =
  | { source: "app"; id: number; at: string; status: string; chase?: boolean }
  | { source: "external"; id: number; at: string; note: string; loggedBy: string }

export const REQUEST_SOURCE_LABEL: Record<RequestHistoryEntry["source"], string> = {
  app: "Sent by the app",
  external: "Sent outside the app — logged manually",
}

/** App-sent and externally logged entries together, most recent first. */
export function mergeRequestHistory(
  app: readonly Extract<RequestHistoryEntry, { source: "app" }>[],
  external: readonly Extract<RequestHistoryEntry, { source: "external" }>[],
): RequestHistoryEntry[] {
  return [...app, ...external].sort((a, b) => {
    const d = Date.parse(b.at) - Date.parse(a.at)
    if (d !== 0) return d
    if (a.source !== b.source) return a.source === "external" ? -1 : 1
    return b.id - a.id
  })
}

export function validateExternalNote(raw: unknown): { ok: true; note: string } | { ok: false; error: string } {
  const note = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : ""
  if (!note) return { ok: false, error: "A note is required: say how and when it was sent." }
  if (note.length < EXTERNAL_NOTE_MIN) return { ok: false, error: "Note is too short: give the channel and detail." }
  if (note.length > EXTERNAL_NOTE_MAX) return { ok: false, error: `Note must be ${EXTERNAL_NOTE_MAX} characters or fewer.` }
  return { ok: true, note }
}

export type ExternalLogResult =
  | { ok: true; auditId: number; at: string; note: string; loggedBy: string }
  | { ok: false; error: string }

export type ExternalLogDeps = {
  isOwner: boolean
  actor: { id: string; name: string }
  note: unknown
  personExists: () => Promise<boolean>
  record: (entry: { note: string; actor: { id: string; name: string } }) => Promise<{ id: number; at: string }>
}

/**
 * Records that a request was sent outside the app. Sends nothing and never
 * touches pay confirmations or pay data: its only write is `record`.
 */
export async function runLogExternalRequest(deps: ExternalLogDeps): Promise<ExternalLogResult> {
  if (!deps.isOwner) return { ok: false, error: "Only owners can log pay-confirmation requests." }
  const v = validateExternalNote(deps.note)
  if (!v.ok) return v
  if (!(await deps.personExists())) return { ok: false, error: "Person not found." }
  const row = await deps.record({ note: v.note, actor: deps.actor })
  return { ok: true, auditId: row.id, at: row.at, note: v.note, loggedBy: deps.actor.name }
}
