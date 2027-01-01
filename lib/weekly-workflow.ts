import "server-only"
import { and, eq, gte, isNotNull, isNull, ne, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { sanitizeStoredAiText } from "@/lib/muse/sanitize-shared"
import {
  weeklyReports,
  actions,
  user as userTable,
  weeklyTakings,
  sites,
  barbers,
} from "@/lib/db/schema"
import { fmtWeekLong, getActions, type ActionRow } from "@/lib/data"
import { canonicalAreaKey, FUNCTION_AREAS } from "@/lib/function-areas"
import { analyseAreaRaid, type RaidAreaAnalysis } from "@/lib/raid-ai"
import { fmtGBP, mostRecentWeekEnding } from "@/lib/format"
import { sendEmail, emailShell } from "@/lib/email"
import {
  getSubmissionStatus,
  getSiteManagerContacts,
  type SubmissionItem,
} from "@/lib/submissions"
import { sweepAutoEscalations } from "@/lib/registers"
import { sendChatDm, sendSpaceChat, sendAreaChat } from "@/lib/google-chat"
import { OWNER_EMAILS, COO_EMAIL, CEO_EMAIL, ESCALATION_EMAILS } from "@/lib/access-types"
import { defaultOwnerEmailForArea } from "@/lib/area-owners"
import { leadEmailForSubmission } from "@/lib/lead-routing-shared"
import {
  evaluateGeneration,
  notSignedOffLines,
  type PartialCloseAcceptance,
} from "@/lib/board-close-shared"
import {
  blockedSubjectSummary,
  planCeoNotices,
  type CeoNoticeState,
} from "@/lib/board-report-ceo-notice-shared"

function notSignedOffHtml(p: PartialCloseAcceptance): string {
  const lines = notSignedOffLines(p)
    .map((l) => `<li>${esc(l)}</li>`)
    .join("")
  return `<div style="margin:0 0 12px;padding:10px 12px;border:1px solid #f59e0b;border-radius:8px;color:#92400e;">
    <p style="margin:0 0 6px;font-weight:600;">Not signed off</p>
    <ul style="margin:0;padding-left:18px;">${lines}</ul>
  </div>`
}
import {
  currentWeekEnding,
  getOrCreateReport,
  getCompanyRecipients,
  getAllRecipients,
  buildComparison,
  runWeeklyAnalysis,
  reviewNarrative,
  synthesiseFinalReview,
  appBaseUrl,
} from "@/lib/reporting"

/**
 * Saturday workflow steps. Each is idempotent and keyed off weekly_reports so
 * the cron can call them at the right times (UK):
 *  - 17:00 remindUsers          → nudge everyone to update their section
 *  - 18:00 submissionAlert       → email leadership who is still outstanding
 *  - 18:00 confirmationPrompt    → urgent "confirm & submit" to each manager/lead
 *  - 19:00 escalateUnconfirmed   → escalate anything still outstanding to owners
 *  - 18:50 runAnalysis          → AI week-on-week KPI analysis
 *  - 19:00 requestCosminNarrative → email COO for a narrative
 *  - 20:00 sendBoardReport      → area scores + AI review to the Company team
 *  - 20:30 requestMartinResponse → email CEO for his response
 */

const ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
}
function esc(s: string): string {
  return s.replace(/[&<>]/g, (c) => ESC[c])
}
/** Render plain AI/narrative text into simple HTML paragraphs. */
function toHtml(text: string): string {
  return esc(text)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px;">${p.replace(/\n/g, "<br/>")}</p>`)
    .join("")
}

// 17:00 — remind all registered users to update their section.
export async function remindUsers(weekEnding = currentWeekEnding()) {
  const report = await getOrCreateReport(weekEnding)
  if (report.remindersSentAt) return { skipped: true, reason: "already sent" }

  // Every registered user (barbers and external collaborators included),
  // not just @COMPANY_DOMAIN accounts — everyone needs to submit their update.
  const recipients = await getAllRecipients()
  const url = appBaseUrl()
  const body = (name: string) =>
    emailShell(
      `Weekly update reminder · w/e ${fmtWeekLong(weekEnding)}`,
      `<p style="margin:0 0 12px;">Hi ${esc(name || "there")},</p>
       <p style="margin:0 0 12px;">This is your Saturday reminder to update your area for the week ending <strong>${fmtWeekLong(
         weekEnding,
       )}</strong>. Please enter your takings, KPIs and any actions before this week's board report goes out.</p>
       <p style="margin:16px 0;"><a href="${url}/data-entry" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Update my section</a></p>
       <p style="margin:0;color:#6b7280;">Thank you.</p>`,
    )

  let sent = 0
  for (const r of recipients) {
    const res = await sendEmail({
      to: r.email,
      subject: `Reminder: update your section (w/e ${fmtWeekLong(weekEnding)})`,
      html: body(r.name),
      kind: "reminder",
      weekEnding,
    })
    if (res.ok) sent++
  }

  await db
    .update(weeklyReports)
    .set({ remindersSentAt: new Date() })
    .where(eq(weeklyReports.weekEnding, weekEnding))
  return { sent, total: recipients.length }
}

// 18:00 — chase outstanding submissions. Each department head receives a chase
// listing ONLY their outstanding items; the owners (Martin + Cosmin) receive
// the full overview of everything still outstanding.
export async function submissionAlert(weekEnding = currentWeekEnding()) {
  const report = await getOrCreateReport(weekEnding)
  if (report.submissionAlertSentAt) return { skipped: true, reason: "already sent" }

  const status = await getSubmissionStatus(weekEnding)
  const url = appBaseUrl()

  // Resolve recipients against registered company users so we use their real
  // names/casing and only email people who actually exist.
  const companyUsers = await getCompanyRecipients()
  const findUser = (email: string) =>
    companyUsers.find((u) => u.email.toLowerCase() === email.toLowerCase())

  const owners = companyUsers.filter((r) =>
    OWNER_EMAILS.includes(r.email.toLowerCase()),
  )

  // Map an outstanding item to the department head responsible for chasing it.
  const headFor = (item: (typeof status.outstanding)[number]): string | null => {
    switch (item.category) {
      case "Takings":
      case "Confirmation":
        return "mario@lessthanzerobarbers.com" // Head of Brands
      case "Training":
        return "ravi@lessthanzerobarbers.com" // Training Director
      case "KPI":
        return item.label.toLowerCase().startsWith("hr")
          ? "luke@lessthanzerobarbers.com" // HR Director
          : "mario@lessthanzerobarbers.com" // Marketing → Head of Brands
      case "Subletting":
      default:
        return null // owners only
    }
  }

  // Build the HTML body for a given recipient + their relevant items.
  const buildHtml = (
    items: typeof status.outstanding,
    forOwner: boolean,
  ) => {
    const intro = status.complete
      ? `<p style="margin:0 0 12px;color:#16a34a;font-weight:600;">All weekly submissions are in for w/e ${fmtWeekLong(
          weekEnding,
        )}. Nothing outstanding ahead of this week's board report.</p>`
      : items.length === 0
        ? `<p style="margin:0 0 12px;color:#16a34a;font-weight:600;">Nothing outstanding in your area for w/e ${fmtWeekLong(
            weekEnding,
          )}. Thank you.</p>`
        : `<p style="margin:0 0 12px;">The following <strong>${items.length}</strong> ${
            items.length === 1 ? "item is" : "items are"
          } still outstanding ahead of this week's board report${
            forOwner ? "" : " in your area"
          }:</p>
       <table style="width:100%;border-collapse:collapse;font-size:13px;margin:0 0 16px;">
         <thead><tr style="color:#6b7280;text-align:left;font-size:11px;text-transform:uppercase;">
           <th style="padding:0 0 6px;">Outstanding</th>
           <th style="padding:0 0 6px;">Owner</th>
           <th style="padding:0 0 6px;text-align:right;">Status</th>
         </tr></thead>
         <tbody>${items
           .map(
             (i) =>
               `<tr>
                 <td style="padding:7px 8px 7px 0;border-bottom:1px solid #f0f0f0;">${esc(
                   i.label,
                 )}</td>
                 <td style="padding:7px 8px 7px 0;border-bottom:1px solid #f0f0f0;color:#6b7280;">${esc(
                   i.ownerRole,
                 )}</td>
                 <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;color:#6b7280;">${esc(
                   i.detail,
                 )}</td>
               </tr>`,
           )
           .join("")}</tbody>
       </table>`

    return emailShell(
      `Submission status · w/e ${fmtWeekLong(weekEnding)}`,
      `${
        forOwner
          ? `<p style="margin:0 0 8px;">Submission readiness: <strong>${
              status.submittedCount
            }/${status.total}</strong> in (${status.pct}%).</p>`
          : ""
      }
     ${intro}
     <p style="margin:16px 0;"><a href="${url}/reports/submissions" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">View submission board</a></p>
     <p style="margin:0;color:#6b7280;">There's still time to chase before this week's board report goes out.</p>`,
    )
  }

  let sent = 0
  const sendToUser = async (
    userEntry: { email: string },
    items: typeof status.outstanding,
    forOwner: boolean,
  ) => {
    const res = await sendEmail({
      to: userEntry.email,
      subject: status.complete
        ? `Submissions complete (w/e ${fmtWeekLong(weekEnding)})`
        : forOwner
          ? `${status.outstandingCount} submissions outstanding (w/e ${fmtWeekLong(
              weekEnding,
            )})`
          : `${items.length} outstanding in your area (w/e ${fmtWeekLong(
              weekEnding,
            )})`,
      html: buildHtml(items, forOwner),
      kind: "submission_alert",
      weekEnding,
    })
    if (res.ok) sent++
  }

  // 1) Owners always get the full overview.
  for (const owner of owners) {
    await sendToUser(owner, status.outstanding, true)
  }

  // 2) Department heads get a chase of only their outstanding items.
  //    Skip anyone who is also an owner (already covered) and skip when there's
  //    nothing outstanding overall.
  if (!status.complete) {
    const byHead = new Map<string, typeof status.outstanding>()
    for (const item of status.outstanding) {
      const head = headFor(item)
      if (!head) continue
      if (OWNER_EMAILS.includes(head.toLowerCase())) continue
      const list = byHead.get(head) ?? []
      list.push(item)
      byHead.set(head, list)
    }
    for (const [head, items] of byHead) {
      const userEntry = findUser(head)
      if (!userEntry) continue // not a registered user → skip
      await sendToUser(userEntry, items, false)
    }
  }

  await db
    .update(weeklyReports)
    .set({ submissionAlertSentAt: new Date() })
    .where(eq(weeklyReports.weekEnding, weekEnding))
  return { sent, outstanding: status.outstandingCount }
}

// ---------------------------------------------------------------------------
// Urgent confirmation prompt (18:00) + owner escalation (19:00).
//
// The 18:00 submissionAlert tells leadership WHO is outstanding. These two
// steps chase the person who actually has to act:
//   1) confirmationPrompt  (18:00) — email the responsible SITE MANAGER (or
//      area lead) an urgent "you must confirm/submit these items tonight".
//   2) escalateUnconfirmed (19:00) — an hour later, anything STILL outstanding
//      is escalated to the COO (Cosmin) with instructions to
//      resolve, plus a copy to the manager so they know it went up.
// Both are idempotent (guarded by weekly_reports.confirm* timestamps).
// ---------------------------------------------------------------------------

// Resolve the email(s) responsible for actioning a single outstanding item.
function responsibleEmailsFor(
  item: SubmissionItem,
  contacts: Map<number, { emails: string[] }>,
): string[] {
  // Site-scoped work (takings, confirmation, subletting, training) → the site
  // manager who owns that site.
  if (item.siteId != null) {
    const emails = contacts.get(item.siteId)?.emails ?? []
    if (emails.length > 0) return emails
    // No resolvable site manager → the accountable area lead from the single
    // mapping (Takings→RTB/Mario, Confirmation→Capacity/Cosmin,
    // Subletting→Cosmin, Training→Ravi). No Mario fallback.
    return [leadEmailForSubmission(item)]
  }
  // Group-level KPI areas (HR→Luke, Training→Ravi, Marketing→Mario, anything
  // unrecognised → programme lead Cosmin, never Mario).
  if (item.category === "KPI") return [leadEmailForSubmission(item)]
  return []
}

// Build the exact in-app URL that resolves a single outstanding item, so the
// recipient lands directly on the page (and week) they need to action rather
// than a generic entry screen.
function deepLinkFor(item: SubmissionItem, weekEnding: string): string {
  const base = appBaseUrl().replace(/\/+$/, "") // strip trailing slash
  const w = `week=${encodeURIComponent(weekEnding)}`
  switch (item.category) {
    case "Takings":
      // Per-barber takings entry, jumped to this site's section.
      return `${base}/data-entry?${w}${item.siteId != null ? `#site-${item.siteId}` : ""}`
    case "Confirmation":
    case "Subletting":
      // Weekly confirmation + subletting live on the scoped single-site page,
      // which BOTH dashboard users and site managers (without dashboard access)
      // can reach — so the deep-link never dead-ends on the no-access screen.
      return item.siteId != null
        ? `${base}/my-site/${item.siteId}?${w}`
        : `${base}/data-entry?${w}`
    case "Training":
      return `${base}/functions/Training/input?${w}`
    case "KPI": {
      const l = item.label.toLowerCase()
      if (l.startsWith("hr")) return `${base}/functions/HR/input?${w}`
      if (l.startsWith("training")) return `${base}/functions/Training/input?${w}`
      return `${base}/functions/Marketing/input?${w}`
    }
    default:
      return `${base}/data-entry?${w}`
  }
}

// Render an outstanding-items table for a chase/escalation email. Every row's
// label is a direct link to the exact page/week that resolves that item.
function outstandingTable(items: SubmissionItem[], weekEnding: string): string {
  return `<table style="width:100%;border-collapse:collapse;font-size:13px;margin:0 0 16px;">
     <thead><tr style="color:#6b7280;text-align:left;font-size:11px;text-transform:uppercase;">
       <th style="padding:0 0 6px;">Outstanding — tap to open</th>
       <th style="padding:0 0 6px;text-align:right;">Status</th>
     </tr></thead>
     <tbody>${items
       .map(
         (i) =>
           `<tr>
             <td style="padding:7px 8px 7px 0;border-bottom:1px solid #f0f0f0;">
               <a href="${deepLinkFor(i, weekEnding)}" style="color:#b91c1c;text-decoration:underline;font-weight:600;">${esc(
                 i.label,
               )}</a>
               <span style="color:#9ca3af;"> &rarr;</span>
             </td>
             <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;color:#b91c1c;">${esc(
               i.detail,
             )}</td>
           </tr>`,
       )
       .join("")}</tbody>
   </table>`
}

// Best-effort Google Chat DM to one responsible person listing their
// outstanding items. Mirrors the email but as a private in-domain Chat message;
// no-ops for out-of-domain people (e.g. gmail/hotmail managers) who stay on
// email. Never throws — Chat failures don't affect the email path.
async function chatDmOutstanding(
  email: string,
  items: SubmissionItem[],
  weekEnding: string,
): Promise<boolean> {
  if (items.length === 0) return false
  const lines = items.map((i) => `${i.label} — ${i.detail}`)
  // Land the button on the first item's exact page/week (site managers usually
  // have a single site's items; leadership can open any item from there).
  const button = { text: "Confirm now", url: deepLinkFor(items[0], weekEnding) }
  const res = await sendChatDm(email, {
    title: `Action needed · w/e ${fmtWeekLong(weekEnding)}`,
    intro: `These items are still outstanding ahead of this week's board report. Tap to confirm:`,
    lines,
    button,
    tone: "urgent",
    // @-mention the responsible person in the space so they get a personal ping.
    mentionEmail: email,
  })
  return res.ok
}

// No-send preview: shows exactly who the 18:00 prompt would email, which items
// each person is responsible for, and the precise deep-link per item — plus who
// the 19:00 escalation would go to. Sends NO email and writes NO timestamps.
export async function dryRunConfirmationPlan(weekEnding = currentWeekEnding()) {
  const status = await getSubmissionStatus(weekEnding)
  const contacts = await getSiteManagerContacts()

  const byPerson = new Map<string, SubmissionItem[]>()
  for (const item of status.outstanding) {
    for (const email of responsibleEmailsFor(item, contacts)) {
      const list = byPerson.get(email) ?? []
      list.push(item)
      byPerson.set(email, list)
    }
  }

  const prompt1800 = [...byPerson.entries()].map(([email, items]) => ({
    email,
    items: items.map((i) => ({
      label: i.label,
      status: i.detail,
      link: deepLinkFor(i, weekEnding),
    })),
  }))

  const responsible = new Set<string>()
  for (const item of status.outstanding)
    for (const email of responsibleEmailsFor(item, contacts))
      responsible.add(email)

  return {
    weekEnding,
    complete: status.complete,
    outstandingCount: status.outstandingCount,
    prompt1800, // who gets the urgent "confirm now" email + their deep-links
    escalation1900: {
      owners: ESCALATION_EMAILS, // escalated to owners after 1hr if still outstanding
      managersChased: [...responsible].filter(
        (e) => !ESCALATION_EMAILS.includes(e.toLowerCase()),
      ),
    },
    siteManagers: [...contacts.values()].map((c) => ({
      site: c.siteName,
      managerName: c.managerName,
      emails: c.emails,
    })),
  }
}

// Send the urgent "confirm now" prompt to ONE specific person for just their
// outstanding items. Used to chase an individual (e.g. a late confirmation)
// without re-emailing everyone or touching the idempotency timestamp.
export async function sendConfirmPromptTo(
  email: string,
  weekEnding = currentWeekEnding(),
) {
  const target = email.trim().toLowerCase()
  const status = await getSubmissionStatus(weekEnding)
  const contacts = await getSiteManagerContacts()

  const items = status.outstanding.filter((item) =>
    responsibleEmailsFor(item, contacts).some(
      (e) => e.toLowerCase() === target,
    ),
  )
  if (items.length === 0)
    return { sent: 0, email: target, reason: "nothing outstanding for this person" }

  const html = emailShell(
    `Action needed · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">Please confirm and submit the following before this week's board report goes out.</p>
     <p style="margin:0 0 12px;">These items for week ending <strong>${fmtWeekLong(
       weekEnding,
     )}</strong> are still outstanding. <strong>Tap each item below</strong> to go straight to the exact page you need to update (enter the figures, then tick the weekly confirmation):</p>
     ${outstandingTable(items, weekEnding)}
     <p style="margin:0;color:#6b7280;">If this isn't resolved within the hour it will be escalated to Cosmin (COO).</p>`,
  )
  const res = await sendEmail({
    to: target,
    subject: `Urgent: confirm ${items.length} item${
      items.length === 1 ? "" : "s"
    } (w/e ${fmtWeekLong(weekEnding)})`,
    html,
    kind: "confirm_prompt",
    weekEnding,
  })
  // Also DM them on Google Chat (best-effort, in-domain only).
  const chat = await chatDmOutstanding(target, items, weekEnding)
  return {
    sent: res.ok ? 1 : 0,
    chat,
    email: target,
    items: items.map((i) => i.label),
  }
}

// 18:00 — urgent prompt to each responsible manager/lead to confirm & submit
// their outstanding items before tonight's board report.
export async function confirmationPrompt(weekEnding = currentWeekEnding()) {
  const report = await getOrCreateReport(weekEnding)
  if (report.confirmPromptSentAt) return { skipped: true, reason: "already sent" }

  const status = await getSubmissionStatus(weekEnding)
  if (status.complete) {
    await db
      .update(weeklyReports)
      .set({ confirmPromptSentAt: new Date() })
      .where(eq(weeklyReports.weekEnding, weekEnding))
    return { sent: 0, reason: "nothing outstanding" }
  }

  const contacts = await getSiteManagerContacts()

  // Group outstanding items by the person who must action them.
  const byPerson = new Map<string, SubmissionItem[]>()
  for (const item of status.outstanding) {
    for (const email of responsibleEmailsFor(item, contacts)) {
      const list = byPerson.get(email) ?? []
      list.push(item)
      byPerson.set(email, list)
    }
  }

  let sent = 0
  let chatSent = 0
  for (const [email, items] of byPerson) {
    const html = emailShell(
      `Action needed · w/e ${fmtWeekLong(weekEnding)}`,
      `<p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">Please confirm and submit the following before this week's board report goes out.</p>
       <p style="margin:0 0 12px;">These items for week ending <strong>${fmtWeekLong(
         weekEnding,
       )}</strong> are still outstanding. <strong>Tap each item below</strong> to go straight to the exact page you need to update (enter the figures, and tick the weekly confirmation once your barbers' takings are in):</p>
       ${outstandingTable(items, weekEnding)}
       <p style="margin:0;color:#6b7280;">If this isn't resolved within the hour it will be escalated to Cosmin (COO).</p>`,
    )
    const res = await sendEmail({
      to: email,
      subject: `Urgent: confirm ${items.length} item${
        items.length === 1 ? "" : "s"
      } (w/e ${fmtWeekLong(weekEnding)})`,
      html,
      kind: "confirm_prompt",
      weekEnding,
    })
    if (res.ok) sent++
    // Also DM them on Google Chat (in-domain only; best-effort, non-blocking).
    if (await chatDmOutstanding(email, items, weekEnding)) chatSent++
  }

  await db
    .update(weeklyReports)
    .set({ confirmPromptSentAt: new Date() })
    .where(eq(weeklyReports.weekEnding, weekEnding))
  return {
    sent,
    chatSent,
    people: byPerson.size,
    outstanding: status.outstandingCount,
  }
}

// 19:00 — one hour after the urgent prompt, escalate anything STILL outstanding
// to the owners with instructions to resolve, cc'ing the responsible manager.
export async function escalateUnconfirmed(weekEnding = currentWeekEnding()) {
  const report = await getOrCreateReport(weekEnding)
  if (report.confirmEscalatedAt) return { skipped: true, reason: "already sent" }

  const status = await getSubmissionStatus(weekEnding)

  const companyUsers = await getCompanyRecipients()
  const owners = companyUsers.filter((r) =>
    ESCALATION_EMAILS.includes(r.email.toLowerCase()),
  )

  if (status.complete) {
    // All-clear: DM the owners a green confirmation that everything is in.
    // (Best-effort Chat only — no all-clear email, matching prior behaviour.)
    for (const owner of owners) {
      await sendChatDm(owner.email, {
        title: `All submissions in · w/e ${fmtWeekLong(weekEnding)}`,
        intro: `Every weekly submission is confirmed and in ahead of this week's board report. Nothing outstanding.`,
        lines: [`${status.submittedCount}/${status.total} submitted (100%)`],
        button: {
          text: "Open submission board",
          url: `${appBaseUrl().replace(/\/+$/, "")}/reports/submissions`,
        },
        tone: "positive",
      })
    }
    await db
      .update(weeklyReports)
      .set({ confirmEscalatedAt: new Date() })
      .where(eq(weeklyReports.weekEnding, weekEnding))
    return { escalated: 0, reason: "all resolved" }
  }

  const contacts = await getSiteManagerContacts()
  const url = appBaseUrl()

  // Which managers are responsible for the still-outstanding items (for cc +
  // the "chase these people" instruction in the owner email).
  const responsible = new Set<string>()
  for (const item of status.outstanding) {
    for (const email of responsibleEmailsFor(item, contacts)) {
      responsible.add(email)
    }
  }

  const html = emailShell(
    `Escalation: unconfirmed submissions · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">${
      status.outstandingCount
    } item${
      status.outstandingCount === 1 ? " is" : "s are"
    } still outstanding more than an hour after the urgent prompt.</p>
     <p style="margin:0 0 12px;">The responsible managers were asked to confirm and have not done so. Please chase them directly to resolve before this week's board report goes out. Each item links to the exact page that resolves it:</p>
     ${outstandingTable(status.outstanding, weekEnding)}
     <p style="margin:0 0 12px;color:#6b7280;">Responsible to chase: ${
       [...responsible].map((e) => esc(e)).join(", ") || "n/a"
     }.</p>
     <p style="margin:16px 0;"><a href="${url}/reports/submissions" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Open submission board</a></p>`,
  )

  let notified = 0
  for (const owner of owners) {
    const res = await sendEmail({
      to: owner.email,
      subject: `Escalation: ${status.outstandingCount} unconfirmed (w/e ${fmtWeekLong(
        weekEnding,
      )})`,
      html,
      kind: "confirm_escalation",
      weekEnding,
    })
    if (res.ok) notified++
    // Also DM owners on Google Chat (best-effort, in-domain only).
    await sendChatDm(owner.email, {
      title: `Escalation · w/e ${fmtWeekLong(weekEnding)}`,
      intro: `${status.outstandingCount} item${
        status.outstandingCount === 1 ? " is" : "s are"
      } still outstanding more than an hour after the urgent prompt. Chase: ${
        [...responsible].join(", ") || "n/a"
      }.`,
      lines: status.outstanding.map((i) => `${i.label} — ${i.detail}`),
      button: {
        text: "Open submission board",
        url: `${url.replace(/\/+$/, "")}/reports/submissions`,
      },
      tone: "urgent",
    })
  }

  // Also nudge each responsible manager that it has now gone up to the owners.
  let managersNudged = 0
  for (const email of responsible) {
    if (ESCALATION_EMAILS.includes(email.toLowerCase())) continue // owner already emailed
    const theirItems = status.outstanding.filter((i) =>
      responsibleEmailsFor(i, contacts).includes(email),
    )
    if (theirItems.length === 0) continue
    const mgrHtml = emailShell(
      `Escalated to leadership · w/e ${fmtWeekLong(weekEnding)}`,
      `<p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">Your outstanding item${
        theirItems.length === 1 ? "" : "s"
      } for w/e ${fmtWeekLong(weekEnding)} ${
        theirItems.length === 1 ? "has" : "have"
      } been escalated to Cosmin (COO).</p>
       <p style="margin:0 0 12px;"><strong>Tap each item below</strong> to open the exact page and resolve it immediately:</p>
       ${outstandingTable(theirItems, weekEnding)}`,
    )
    const res = await sendEmail({
      to: email,
      subject: `Escalated: resolve ${theirItems.length} outstanding item${
        theirItems.length === 1 ? "" : "s"
      } now (w/e ${fmtWeekLong(weekEnding)})`,
      html: mgrHtml,
      kind: "confirm_escalation",
      weekEnding,
    })
    if (res.ok) managersNudged++
    // Also DM the manager on Google Chat (best-effort, in-domain only).
    await chatDmOutstanding(email, theirItems, weekEnding)
  }

  await db
    .update(weeklyReports)
    .set({ confirmEscalatedAt: new Date() })
    .where(eq(weeklyReports.weekEnding, weekEnding))
  return {
    escalated: status.outstandingCount,
    ownersNotified: notified,
    managersNudged,
  }
}

// 18:50 — run the AI week-on-week analysis across all KPI areas.
export async function runAnalysis(weekEnding = currentWeekEnding()) {
  const { analysis, scorecard } = await runWeeklyAnalysis(weekEnding)
  return {
    overallRag: scorecard.overallRag,
    overallPct: scorecard.overallPct,
    analysisChars: analysis.length,
  }
}

// 19:00 — ask Cosmin (COO) for a narrative to add to the AI analysis.
export async function requestCosminNarrative(weekEnding = currentWeekEnding()) {
  const [report] = await db
    .select()
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, weekEnding))
  if (!report) return { skipped: true, reason: "no report" }

  const recipients = await getCompanyRecipients()
  const cosmin = recipients.find((r) => r.email.toLowerCase().startsWith("cosmin@"))
  if (!cosmin) return { skipped: true, reason: "cosmin not found" }

  const url = appBaseUrl()
  const html = emailShell(
    `Your narrative needed · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;">Hi ${esc(cosmin.name || "Cosmin")},</p>
     <p style="margin:0 0 12px;">The AI week-on-week analysis is ready${
       report.overallPct != null ? ` (overall ${report.overallPct}%)` : ""
     }. Please add your COO narrative so it can be combined and sent to Martin.</p>
     <div style="background:#f4f4f5;border-radius:8px;padding:12px;margin:0 0 16px;">${toHtml(
       sanitizeStoredAiText(report.aiAnalysis) ?? "Analysis pending.",
     )}</div>
     <p style="margin:16px 0;"><a href="${url}/reports/${weekEnding}#leadership-input" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Add my narrative</a></p>`,
  )

  const res = await sendEmail({
    to: cosmin.email,
    subject: `Action: add your narrative (w/e ${fmtWeekLong(weekEnding)})`,
    html,
    kind: "narrative_request",
    weekEnding,
  })
  // Also post to the Executive Team Chat space (leadership update; best-effort,
  // non-blocking).
  const chat = await sendSpaceChat(
    "executive",
    {
      title: `Cosmin's COO narrative needed · w/e ${fmtWeekLong(weekEnding)}`,
      intro: `The AI week-on-week analysis is ready${
        report.overallPct != null ? ` (overall ${report.overallPct}%)` : ""
      }. Cosmin, please add your COO narrative so it can be combined and sent to Martin ahead of the board report.`,
      lines: [],
      button: {
        text: "Add my narrative",
        url: `${url.replace(/\/+$/, "")}/reports/${weekEnding}#leadership-input`,
      },
      tone: "urgent",
    },
    cosmin.name || "Cosmin",
  )
  return { sent: res.ok, chat: chat.ok, to: cosmin.email }
}

// 20:00 — email the area scores + AI review to the Company team.
export async function sendBoardReport(weekEnding = currentWeekEnding()) {
  const [report] = await db
    .select()
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, weekEnding))
  if (!report) return { skipped: true, reason: "no report" }

  const { rows } = await buildComparison(weekEnding)
  // Prefer the stored final AI wrap-around (folds analysis + COO + CEO). Fall
  // back to an on-the-fly review only if it's somehow absent (e.g. the report
  // was sent outside the orchestrator).
  const review = report.finalAnalysis ?? (await reviewNarrative(weekEnding))

  const rowsHtml = rows
    .map(
      (r) =>
        `<tr>
          <td style="padding:8px 0;border-bottom:1px solid #f0f0f0;">${esc(r.area)}</td>
          <td style="padding:8px 0;border-bottom:1px solid #f0f0f0;text-align:right;font-weight:600;">${r.currPct}%</td>
          <td style="padding:8px 0;border-bottom:1px solid #f0f0f0;text-align:right;color:#6b7280;">${
            r.prevPct === null ? "—" : `${r.prevPct}%`
          }</td>
          <td style="padding:8px 0;border-bottom:1px solid #f0f0f0;text-align:right;text-transform:capitalize;color:${
            r.trend === "improving"
              ? "#16a34a"
              : r.trend === "declining"
                ? "#dc2626"
                : "#6b7280"
          };">${r.trend}</td>
        </tr>`,
    )
    .join("")

  const missingNote =
    !report.cosminNarrative || !report.martinResponse
      ? `<p style="margin:0 0 12px;color:#d97706;">Note: ${
          !report.cosminNarrative ? "COO narrative" : ""
        }${!report.cosminNarrative && !report.martinResponse ? " and " : ""}${
          !report.martinResponse ? "CEO response" : ""
        } not yet submitted; this review reflects the data available so far.</p>`
      : ""

  const partial = (report.cadenceState as CadenceState | null)?.partialClose
  const notSignedOffNote = partial ? notSignedOffHtml(partial) : ""

  const html = emailShell(
    `Weekly board report · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 8px;">Overall: <strong>${report.overallPct ?? "—"}%</strong></p>
     ${missingNote}
     ${notSignedOffNote}
     <table style="width:100%;border-collapse:collapse;font-size:13px;margin:12px 0 20px;">
       <thead><tr style="color:#6b7280;text-align:left;font-size:11px;text-transform:uppercase;">
         <th style="padding:0 0 6px;">Area</th>
         <th style="padding:0 0 6px;text-align:right;">This wk</th>
         <th style="padding:0 0 6px;text-align:right;">Last wk</th>
         <th style="padding:0 0 6px;text-align:right;">Trend</th>
       </tr></thead>
       <tbody>${rowsHtml}</tbody>
     </table>
     <h3 style="margin:0 0 8px;font-size:14px;">AI review</h3>
     ${toHtml(review)}
     ${
       report.cosminNarrative
         ? `<h3 style="margin:20px 0 8px;font-size:14px;">COO narrative</h3>${toHtml(report.cosminNarrative)}`
         : ""
     }
     ${
       report.martinResponse
         ? `<h3 style="margin:20px 0 8px;font-size:14px;">CEO response</h3>${toHtml(report.martinResponse)}`
         : ""
     }
     <p style="margin:16px 0 0;"><a href="${appBaseUrl()}/reports/${weekEnding}" style="color:#111827;font-weight:600;">View full report →</a></p>`,
  )

  const recipients = await getCompanyRecipients()
  let sent = 0
  for (const r of recipients) {
    const res = await sendEmail({
      to: r.email,
      subject: `LTZ weekly board report — ${
        report.overallPct != null ? `${report.overallPct}% ` : ""
      }(w/e ${fmtWeekLong(weekEnding)})`,
      html,
      kind: "board_report",
      weekEnding,
    })
    if (res.ok) sent++
  }

  // Post the board-level summary to the Executive Team Chat space (best-effort).
  const decliners = rows.filter((r) => r.trend === "declining").map((r) => r.area)
  await sendSpaceChat("executive", {
    title: `Weekly board report · w/e ${fmtWeekLong(weekEnding)}`,
    intro: `Overall: ${report.overallPct ?? "—"}%.${decliners.length ? ` Declining: ${decliners.join(", ")}.` : ""}`,
    lines: rows.map((r) => `${r.area}: ${r.currPct}% (${r.trend})`),
    button: {
      text: "View full report",
      url: `${appBaseUrl().replace(/\/+$/, "")}/reports/${weekEnding}`,
    },
    tone: (report.overallRag ?? "amber") === "red" ? "urgent" : "info",
  })

  await db
    .update(weeklyReports)
    .set({ reportSentAt: new Date() })
    .where(eq(weeklyReports.weekEnding, weekEnding))
  return { sent, total: recipients.length }
}

// 20:30 — ask Martin (CEO) for his response to the narrative.
export async function requestMartinResponse(weekEnding = currentWeekEnding()) {
  const [report] = await db
    .select()
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, weekEnding))
  if (!report) return { skipped: true, reason: "no report" }

  const recipients = await getCompanyRecipients()
  const martin = recipients.find((r) => r.email.toLowerCase().startsWith("martin@"))
  if (!martin) return { skipped: true, reason: "martin not found" }

  const url = appBaseUrl()
  const html = emailShell(
    `Your response needed · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;">Hi ${esc(martin.name || "Martin")},</p>
     <p style="margin:0 0 12px;">Please add your CEO response to this week's analysis and Cosmin's narrative.</p>
     <div style="background:#f4f4f5;border-radius:8px;padding:12px;margin:0 0 12px;">
       <strong style="font-size:12px;color:#6b7280;text-transform:uppercase;">AI analysis</strong>
       ${toHtml(sanitizeStoredAiText(report.aiAnalysis) ?? "Pending.")}
       <strong style="font-size:12px;color:#6b7280;text-transform:uppercase;">COO narrative</strong>
       ${toHtml(report.cosminNarrative ?? "Not yet submitted.")}
     </div>
     <p style="margin:16px 0;"><a href="${url}/reports/${weekEnding}#leadership-input" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Add my response</a></p>`,
  )

  const res = await sendEmail({
    to: martin.email,
    subject: `Action: add your response (w/e ${fmtWeekLong(weekEnding)})`,
    html,
    kind: "narrative_request",
    weekEnding,
  })
  // Also post to the Executive Team Chat space (leadership update; best-effort,
  // non-blocking).
  const chat = await sendSpaceChat(
    "executive",
    {
      title: `Martin's CEO response needed · w/e ${fmtWeekLong(weekEnding)}`,
      intro: report.cosminNarrative
        ? `Cosmin's COO narrative and the AI analysis are ready. Martin, please add your CEO response.`
        : `The AI analysis is ready (Cosmin's narrative still pending). Martin, please add your CEO response.`,
      lines: [],
      button: {
        text: "Add my response",
        url: `${url.replace(/\/+$/, "")}/reports/${weekEnding}#leadership-input`,
      },
      tone: "urgent",
    },
    martin.name || "Martin",
  )
  return { sent: res.ok, chat: chat.ok, to: martin.email }
}

// Weekly — email Martin & Cosmin the cash vs card Ready-To-Bank (RTB / house
// rent share) for the week, broken down by brand. RTB cash = sum of cash_rent,
// RTB card = sum of card_rent across all takings for the week, grouped by the
// site's brand.
export async function sendBrandRtbSummary(weekEnding = currentWeekEnding()) {
  const rows = await db
    .select({
      brand: sites.brand,
      cashRtb: sql<number>`coalesce(sum(${weeklyTakings.cashRent}), 0)`,
      cardRtb: sql<number>`coalesce(sum(${weeklyTakings.cardRent}), 0)`,
    })
    .from(weeklyTakings)
    .innerJoin(sites, eq(weeklyTakings.siteId, sites.id))
    .where(eq(weeklyTakings.weekEnding, weekEnding))
    .groupBy(sites.brand)
    .orderBy(sites.brand)

  const brands = rows.map((r) => ({
    brand: r.brand,
    cash: Number(r.cashRtb ?? 0),
    card: Number(r.cardRtb ?? 0),
  }))
  const totalCash = brands.reduce((a, b) => a + b.cash, 0)
  const totalCard = brands.reduce((a, b) => a + b.card, 0)
  const grand = totalCash + totalCard

  const rowsHtml =
    brands.length === 0
      ? `<tr><td colspan="4" style="padding:12px 0;color:#6b7280;">No takings recorded for this week yet.</td></tr>`
      : brands
          .map(
            (b) =>
              `<tr>
                <td style="padding:8px 8px 8px 0;border-bottom:1px solid #f0f0f0;">${esc(
                  b.brand,
                )}</td>
                <td style="padding:8px 8px 8px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${fmtGBP(
                  b.cash,
                )}</td>
                <td style="padding:8px 8px 8px 0;border-bottom:1px solid #f0f0f0;text-align:right;">${fmtGBP(
                  b.card,
                )}</td>
                <td style="padding:8px 0;border-bottom:1px solid #f0f0f0;text-align:right;font-weight:600;">${fmtGBP(
                  b.cash + b.card,
                )}</td>
              </tr>`,
          )
          .join("")

  const url = appBaseUrl()
  const html = emailShell(
    `Cash & card RTB by brand · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;">Ready-To-Bank (house rent share) for the week ending <strong>${fmtWeekLong(
      weekEnding,
    )}</strong>, split by payment method and broken down by brand.</p>
     <table style="width:100%;border-collapse:collapse;font-size:13px;margin:0 0 16px;">
       <thead><tr style="color:#6b7280;text-align:left;font-size:11px;text-transform:uppercase;">
         <th style="padding:0 0 6px;">Brand</th>
         <th style="padding:0 0 6px;text-align:right;">Cash RTB</th>
         <th style="padding:0 0 6px;text-align:right;">Card RTB</th>
         <th style="padding:0 0 6px;text-align:right;">Total</th>
       </tr></thead>
       <tbody>${rowsHtml}</tbody>
       <tfoot><tr style="font-weight:700;">
         <td style="padding:10px 8px 0 0;">All brands</td>
         <td style="padding:10px 8px 0 0;text-align:right;">${fmtGBP(totalCash)}</td>
         <td style="padding:10px 8px 0 0;text-align:right;">${fmtGBP(totalCard)}</td>
         <td style="padding:10px 0 0;text-align:right;">${fmtGBP(grand)}</td>
       </tr></tfoot>
     </table>
     <p style="margin:16px 0;"><a href="${url}/reports" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">View full report</a></p>
     <p style="margin:0;color:#6b7280;">Automated weekly summary.</p>`,
  )

  let sent = 0
  for (const email of OWNER_EMAILS) {
    const res = await sendEmail({
      to: email,
      subject: `Cash & card RTB by brand (w/e ${fmtWeekLong(weekEnding)})`,
      html,
      kind: "brand_rtb_summary",
      weekEnding,
    })
    if (res.ok) sent++
  }

  // Post the RTB summary to the Executive Team Chat space (best-effort).
  await sendSpaceChat("executive", {
    title: `Cash & card RTB by brand · w/e ${fmtWeekLong(weekEnding)}`,
    intro: `Ready-To-Bank (house rent share) for the week: ${fmtGBP(
      grand,
    )} total (cash ${fmtGBP(totalCash)}, card ${fmtGBP(totalCard)}).`,
    lines: brands.map((b) => `${b.brand}: ${fmtGBP(b.cash + b.card)}`),
    button: {
      text: "View full report",
      url: `${url.replace(/\/+$/, "")}/reports`,
    },
    tone: "info",
  })

  return { brands: brands.length, totalCash, totalCard, sent }
}

// Daily 07:00 UK — email each owner the open actions that need attention, so the
// person responsible gets a direct daily nudge (not just a leadership digest).
// "Needs attention" is the internal status from getActions() (age + priority +
// KPI + the 5x5/Strategy "until done" rule, or a manual pin); it is never
// shown as a colour or label. Actions are matched to a user by ownerUserId where set, otherwise by the
// owner name matching a registered user's name. Actions with no resolvable
// email are skipped (and reported) so nothing fails silently.
export async function remindRedActionOwners() {
  const all = await getActions()
  const redOpen = all.filter((a) => a.rag === "red" && a.status !== "Closed")

  if (redOpen.length === 0) {
    return { owners: 0, emailsSent: 0, actions: 0, unassigned: 0 }
  }

  const users = await db
    .select({ id: userTable.id, name: userTable.name, email: userTable.email })
    .from(userTable)
  const byId = new Map(users.map((u) => [u.id, u]))
  const byName = new Map(
    users.map((u) => [u.name.trim().toLowerCase(), u]),
  )

  // Group red actions by the resolved recipient email.
  type Recipient = { email: string; name: string; items: typeof redOpen }
  const groups = new Map<string, Recipient>()
  let unassigned = 0

  for (const a of redOpen) {
    const u =
      (a.ownerUserId ? byId.get(a.ownerUserId) : undefined) ??
      byName.get(a.owner.trim().toLowerCase())
    if (!u) {
      unassigned++
      continue
    }
    const key = u.email.toLowerCase()
    if (!groups.has(key)) {
      groups.set(key, { email: u.email, name: u.name, items: [] })
    }
    groups.get(key)!.items.push(a)
  }

  const url = appBaseUrl()
  let emailsSent = 0
  let actionsCovered = 0

  for (const r of groups.values()) {
    actionsCovered += r.items.length
    const rowsHtml = r.items
      .map((a) => {
        const reason = a.overdue
          ? `${a.daysOverdue} day${a.daysOverdue === 1 ? "" : "s"} overdue`
          : canonicalAreaKey(a.functionArea) === "Strategy"
            ? "5x5 plan — red until done"
            : `${a.priority} priority`
        return `<tr>
            <td style="padding:8px 8px 8px 0;border-bottom:1px solid #f0f0f0;">${esc(
              a.title,
            )}</td>
            <td style="padding:8px 8px 8px 0;border-bottom:1px solid #f0f0f0;color:#6b7280;">${esc(
              a.functionArea,
            )}</td>
            <td style="padding:8px 8px 8px 0;border-bottom:1px solid #f0f0f0;color:#6b7280;">${esc(
              reason,
            )}</td>
            <td style="padding:8px 0;border-bottom:1px solid #f0f0f0;text-align:right;color:${
              a.dueDate ? "#dc2626" : "#6b7280"
            };">${a.dueDate ? `Due ${String(a.dueDate)}` : "No due date"}</td>
          </tr>`
      })
      .join("")

    const html = emailShell(
      "Your actions need attention",
      `<p style="margin:0 0 12px;">Hi ${esc(r.name || "there")},</p>
       <p style="margin:0 0 12px;">You have <strong>${
         r.items.length
       }</strong> ${
         r.items.length === 1 ? "action" : "actions"
       } overdue or escalated and not yet closed. Please review and update ${
         r.items.length === 1 ? "it" : "them"
       } today.</p>
       <table style="width:100%;border-collapse:collapse;font-size:13px;margin:0 0 16px;">
         <thead><tr style="color:#6b7280;text-align:left;font-size:11px;text-transform:uppercase;">
           <th style="padding:0 0 6px;">Action</th>
           <th style="padding:0 0 6px;">Area</th>
           <th style="padding:0 0 6px;">Why red</th>
           <th style="padding:0 0 6px;text-align:right;">Due</th>
         </tr></thead>
         <tbody>${rowsHtml}</tbody>
       </table>
       <p style="margin:16px 0;"><a href="${url}/governance?tab=actions" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Review my actions</a></p>
       <p style="margin:0;color:#6b7280;">This is an automated daily reminder sent at 07:00.</p>`,
    )

    const res = await sendEmail({
      to: r.email,
      subject: `${r.items.length} red action${
        r.items.length === 1 ? "" : "s"
      } need your attention`,
      html,
      kind: "red_action_reminder",
      weekEnding: null,
    })
    if (res.ok) emailsSent++
  }

  // Also post each area's red actions to that area's Chat space (best-effort),
  // so the responsible team sees the chase in-channel, not just by email.
  const byArea = new Map<string, typeof redOpen>()
  for (const a of redOpen) {
    const key = canonicalAreaKey(a.functionArea)
    const list = byArea.get(key) ?? []
    list.push(a)
    byArea.set(key, list)
  }
  let chatPosts = 0
  for (const [areaKey, items] of byArea) {
    const res = await sendAreaChat(areaKey, {
      title: `${items.length} red action${
        items.length === 1 ? "" : "s"
      } need attention`,
      intro: `These ${canonicalAreaKey(areaKey)} actions need attention and are not yet closed. Please review and update today.`,
      lines: items.map(
        (a) =>
          `${a.title}${a.dueDate ? ` — due ${String(a.dueDate)}` : ""}${
            a.overdue ? ` (${a.daysOverdue}d overdue)` : ""
          }`,
      ),
      button: { text: "Review actions", url: `${url.replace(/\/+$/, "")}/governance?tab=actions` },
      tone: "urgent",
    })
    if (res.ok) chatPosts++
  }

  return {
    owners: groups.size,
    emailsSent,
    chatPosts,
    actions: actionsCovered,
    unassigned,
  }
}

// Daily — run the auto-escalation sweep so overdue / persistently-red actions
// escalate on time without anyone having to open the Actions page. When new
// items escalate, email the COO (Cosmin) a digest so the "AI timed
// actions" are visible, not silent.
export async function runDailyEscalation() {
  const escalated = await sweepAutoEscalations()
  if (escalated === 0) return { escalated: 0, notified: 0 }

  const recipients = await getCompanyRecipients()
  const owners = recipients.filter((r) =>
    ESCALATION_EMAILS.includes(r.email.toLowerCase()),
  )
  const url = appBaseUrl()
  const html = emailShell(
    "Actions auto-escalated",
    `<p style="margin:0 0 12px;"><strong>${escalated}</strong> open ${
      escalated === 1 ? "action has" : "actions have"
    } been automatically escalated because they are overdue by 7+ days or have been red for 2+ weeks without resolution.</p>
     <p style="margin:16px 0;"><a href="${url}/governance?tab=actions" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Review escalated actions</a></p>
     <p style="margin:0;color:#6b7280;">This is an automated daily check.</p>`,
  )

  let notified = 0
  for (const owner of owners) {
    const res = await sendEmail({
      to: owner.email,
      subject: `${escalated} action${escalated === 1 ? "" : "s"} auto-escalated`,
      html,
      kind: "auto_escalation",
      weekEnding: null,
    })
    if (res.ok) notified++
  }

  // Also post the escalation digest to the Executive Team Chat space, and break
  // the currently-escalated open actions out to each owning area's space so the
  // responsible team sees them in-channel (best-effort).
  await sendSpaceChat("executive", {
    title: "Actions auto-escalated",
    intro: `${escalated} open ${
      escalated === 1 ? "action has" : "actions have"
    } been automatically escalated (overdue 7+ days or red for 2+ weeks).`,
    lines: [],
    button: { text: "Review escalated actions", url: `${url.replace(/\/+$/, "")}/governance?tab=actions` },
    tone: "urgent",
  })

  const allNow = await getActions()
  const escalatedOpen = allNow.filter(
    (a) => a.escalated && a.status !== "Closed" && a.status !== "Proposed",
  )
  const byArea = new Map<string, typeof escalatedOpen>()
  for (const a of escalatedOpen) {
    const key = canonicalAreaKey(a.functionArea)
    const list = byArea.get(key) ?? []
    list.push(a)
    byArea.set(key, list)
  }
  for (const [areaKey, items] of byArea) {
    await sendAreaChat(areaKey, {
      title: `${items.length} escalated action${items.length === 1 ? "" : "s"}`,
      intro: `These ${canonicalAreaKey(areaKey)} actions are escalated and still open. Please prioritise resolution.`,
      lines: items.map(
        (a) => `${a.title}${a.dueDate ? ` — due ${String(a.dueDate)}` : ""}`,
      ),
      button: { text: "Review actions", url: `${url.replace(/\/+$/, "")}/governance?tab=actions` },
      tone: "urgent",
    })
  }

  return { escalated, notified }
}

// ---------------------------------------------------------------------------
// Weekly AI "strategic coach" — systemic RAID analysis (raidAiAnalysis).
//
// Once a week the AI reviews every functional area's RAID log, spots the
// "dismal"/systemic issues (things people can see but haven't got to the root
// of, or don't know how to execute on), performs a root-cause analysis, coaches
// the accountable owner, and drafts a resolution plan (actions + owners + due
// dates). For each systemic area it:
//   - emails the area's accountable owner (cc Cosmin as COO + Martin as CEO)
//   - creates the proposed actions in the RAID log as status "Proposed" so the
//     owner can Accept or Dismiss them on the governance page.
// Idempotent per week via weekly_reports.raid_ai_sent_at.
// ---------------------------------------------------------------------------

const RAID_AI_CC = [COO_EMAIL]

function priorityRank(p: string): number {
  return p === "High" ? 0 : p === "Low" ? 2 : 1
}

// Render one area analysis as an email section (situation → root cause →
// coaching → draft plan table).
function raidAnalysisSection(a: RaidAreaAnalysis, weekEnding: string): string {
  const today = new Date()
  const planRows = a.proposedActions
    .map((p) => {
      const due = new Date(today)
      due.setDate(due.getDate() + p.dueInDays)
      const dueStr = due.toISOString().slice(0, 10)
      return `<tr>
          <td style="padding:7px 8px 7px 0;border-bottom:1px solid #f0f0f0;font-weight:600;">${esc(p.title)}<div style="font-weight:400;color:#6b7280;">${esc(p.description)}</div></td>
          <td style="padding:7px 8px 7px 0;border-bottom:1px solid #f0f0f0;color:#6b7280;white-space:nowrap;">${esc(p.owner)}</td>
          <td style="padding:7px 0;border-bottom:1px solid #f0f0f0;text-align:right;color:#6b7280;white-space:nowrap;">${esc(p.priority)} · ${esc(dueStr)}</td>
        </tr>`
    })
    .join("")

  return `<div style="margin:0 0 28px;padding:0 0 4px;">
      <p style="margin:0 0 4px;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.03em;color:#6b7280;">${esc(a.areaLabel)}${a.systemic ? " · systemic issue" : ""}</p>
      <p style="margin:0 0 12px;font-size:16px;font-weight:700;color:#111827;">${esc(a.headline)}</p>
      <p style="margin:0 0 4px;font-size:12px;font-weight:600;color:#6b7280;">What the register shows</p>
      <p style="margin:0 0 12px;color:#374151;">${esc(a.situation)}</p>
      <p style="margin:0 0 4px;font-size:12px;font-weight:600;color:#6b7280;">Root cause</p>
      <p style="margin:0 0 12px;color:#374151;">${esc(a.rootCause)}</p>
      <p style="margin:0 0 4px;font-size:12px;font-weight:600;color:#6b7280;">Coaching</p>
      <p style="margin:0 0 12px;color:#374151;">${esc(a.coaching)}</p>
      <p style="margin:0 0 6px;font-size:12px;font-weight:600;color:#6b7280;">Draft resolution plan</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin:0 0 4px;">
        <thead><tr style="color:#6b7280;text-align:left;font-size:11px;text-transform:uppercase;">
          <th style="padding:0 0 6px;">Action</th><th style="padding:0 0 6px;">Owner</th><th style="padding:0 0 6px;text-align:right;">Priority · due</th>
        </tr></thead>
        <tbody>${planRows}</tbody>
      </table>
      <p style="margin:6px 0 0;color:#9ca3af;font-size:12px;">These actions have been added to the RAID log as <strong>Proposed</strong> — open the register to accept or dismiss them.</p>
    </div>`
}

// Analyse every functional area's RAID log and return the analyses (systemic
// first). Pure read + AI; writes nothing. Reused by the send step + dry run.
async function computeRaidAnalyses(): Promise<RaidAreaAnalysis[]> {
  const all = await getActions()
  const byArea = new Map<string, ActionRow[]>()
  for (const a of all) {
    const key = canonicalAreaKey(a.functionArea)
    const list = byArea.get(key) ?? []
    list.push(a)
    byArea.set(key, list)
  }
  const analyses: RaidAreaAnalysis[] = []
  for (const area of FUNCTION_AREAS) {
    const entries = byArea.get(area.key) ?? []
    if (entries.filter((e) => e.status !== "Closed").length === 0) continue
    analyses.push(await analyseAreaRaid({ area: area.key, entries }))
  }
  return analyses
}

// Insert the AI's proposed actions into the RAID log as status "Proposed",
// deduped against any existing Proposed entry with the same area + title. Owner
// is the area's accountable lead; ownerUserId resolved when that lead has a
// login. Returns the number of new draft entries created.
async function createProposedActions(
  analysis: RaidAreaAnalysis,
  owners: { email: string; name: string; id: string }[],
): Promise<number> {
  if (analysis.proposedActions.length === 0) return 0
  const existing = await db
    .select({ title: actions.title })
    .from(actions)
    .where(
      and(
        eq(actions.functionArea, analysis.area),
        eq(actions.status, "Proposed"),
      ),
    )
  const existingTitles = new Set(existing.map((e) => e.title.trim().toLowerCase()))

  const ownerEmail = defaultOwnerEmailForArea(analysis.area)
  const ownerUser = owners.find(
    (u) => u.email.toLowerCase() === ownerEmail.toLowerCase(),
  )
  const today = new Date()

  let created = 0
  for (const p of analysis.proposedActions) {
    if (existingTitles.has(p.title.trim().toLowerCase())) continue
    const due = new Date(today)
    due.setDate(due.getDate() + p.dueInDays)
    await db.insert(actions).values({
      title: p.title,
      description: p.description,
      functionArea: analysis.area,
      entryType: "Action",
      owner: ownerUser?.name ?? ownerEmail,
      ownerUserId: ownerUser?.id ?? null,
      priority: p.priority,
      status: "Proposed",
      rag: "amber",
      dueDate: due.toISOString().slice(0, 10),
    })
    created++
  }
  return created
}

// Weekly — AI strategic-coach analysis of the whole RAID log. Emails each
// area's accountable owner (cc Cosmin + Martin) with the root-cause analysis
// and a draft plan, and files the proposed actions for review.
export async function raidAiAnalysis(weekEnding = mostRecentWeekEnding()) {
  const report = await getOrCreateReport(weekEnding)
  if (report.raidAiSentAt) return { skipped: true, reason: "already sent" }

  const analyses = await computeRaidAnalyses()
  // Owners with ids so proposed actions can be linked to the accountable lead's
  // login (used for their open-action view + scoping).
  const owners = await db
    .select({ id: userTable.id, name: userTable.name, email: userTable.email })
    .from(userTable)
  const url = appBaseUrl().replace(/\/+$/, "")

  // Group analyses by their accountable owner email so someone who owns several
  // areas gets ONE coaching email.
  const byOwner = new Map<string, RaidAreaAnalysis[]>()
  for (const a of analyses) {
    if (!a.systemic) continue // only email where there's a real systemic issue
    const email = defaultOwnerEmailForArea(a.area).toLowerCase()
    const list = byOwner.get(email) ?? []
    list.push(a)
    byOwner.set(email, list)
  }

  // File proposed actions for EVERY systemic area (even if we can't email).
  let proposedCreated = 0
  for (const a of analyses) {
    if (!a.systemic) continue
    proposedCreated += await createProposedActions(a, owners)
  }

  let emailsSent = 0
  for (const [email, areaAnalyses] of byOwner) {
    const ordered = [...areaAnalyses].sort(
      (x, y) =>
        priorityRank(y.proposedActions[0]?.priority ?? "Medium") -
        priorityRank(x.proposedActions[0]?.priority ?? "Medium"),
    )
    const owner = owners.find((u) => u.email.toLowerCase() === email)
    // Greet by first name only (e.g. "Hi Mario," not "Hi Mario Rossi,").
    const name = owner?.name?.trim().split(/\s+/)[0] || "there"
    const areaWord =
      ordered.length === 1 ? ordered[0].areaLabel : `${ordered.length} of your areas`
    const html = emailShell(
      `Strategic coaching · w/e ${fmtWeekLong(weekEnding)}`,
      `<p style="margin:0 0 12px;">Hi ${esc(name)},</p>
       <p style="margin:0 0 16px;">I've reviewed the RAID log for ${esc(
         areaWord,
       )} and spotted ${
         ordered.length === 1 ? "a systemic issue" : "systemic issues"
       } worth getting ahead of. Below is what the data shows, the likely root cause, how to approach it, and a draft plan. The proposed actions are already in the register as <strong>Proposed</strong> for you to accept or adjust.</p>
       ${ordered.map((a) => raidAnalysisSection(a, weekEnding)).join("")}
       <p style="margin:16px 0;"><a href="${url}/governance?tab=actions" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Review &amp; accept the plan</a></p>
       <p style="margin:0;color:#6b7280;">Automated weekly analysis from the LTZ governance dashboard. Cosmin (COO) and Martin (CEO) are copied.</p>`,
    )
    const res = await sendEmail({
      to: email,
      cc: RAID_AI_CC.filter((c) => c.toLowerCase() !== email),
      subject: `Strategic coaching: ${
        ordered.length === 1 ? ordered[0].areaLabel : `${ordered.length} areas`
      } need attention (w/e ${fmtWeekLong(weekEnding)})`,
      html,
      kind: "raid_ai_analysis",
      weekEnding,
    })
    if (res.ok) emailsSent++
  }

  // Post each systemic area's coaching summary to its own Chat space, so the
  // responsible team sees the root-cause + draft plan in-channel (best-effort).
  let chatPosts = 0
  for (const a of analyses) {
    if (!a.systemic) continue
    const res = await sendAreaChat(a.area, {
      title: `Strategic coaching: ${a.areaLabel}`,
      intro: `${a.headline} — ${a.rootCause}`,
      lines: a.proposedActions.map(
        (p) => `${p.title} (${p.owner}, ${p.priority}, due in ${p.dueInDays}d)`,
      ),
      button: { text: "Review & accept the plan", url: `${url}/governance?tab=actions` },
      tone: "urgent",
    })
    if (res.ok) chatPosts++
  }

  await db
    .update(weeklyReports)
    .set({ raidAiSentAt: new Date() })
    .where(eq(weeklyReports.weekEnding, weekEnding))

  return {
    areasAnalysed: analyses.length,
    chatPosts,
    systemic: analyses.filter((a) => a.systemic).length,
    ownersEmailed: byOwner.size,
    emailsSent,
    proposedCreated,
  }
}

// No-send preview of the weekly RAID AI analysis: returns each area's verdict
// and draft plan, writing nothing and sending nothing.
export async function dryRunRaidAiAnalysis() {
  const analyses = await computeRaidAnalyses()
  return analyses.map((a) => ({
    area: a.areaLabel,
    systemic: a.systemic,
    headline: a.headline,
    rootCause: a.rootCause,
    owner: defaultOwnerEmailForArea(a.area),
    proposedActions: a.proposedActions,
  }))
}

// ---------------------------------------------------------------------------
// Event-driven weekly cadence orchestrator
//
// Replaces the fixed-time chain (18:00 prompt / 19:00 escalate / 19:00 COO /
// 20:00 board / 20:30 CEO). A single tick (every 30 min from Sat 17:00) walks
// the chain and only advances a stage when the PREVIOUS one is actually
// complete. While a stage is outstanding it CHASES the responsible people every
// 30 min and escalates to the owners after 1h. The board report is NEVER
// auto-sent — it only goes out once the CEO response AND the final AI
// wrap-around exist.
//
// Chain: collection complete → AI analysis → COO narrative → CEO response →
//        final AI wrap-around → consolidated board report to all @company.
// ---------------------------------------------------------------------------

// Each stage sends ONE request, then a single owner escalation fires once after
// this delay as a safety net if the stage is still stuck. The state-machine
// gates (collection → COO → CEO → board report) hold the report until each
// stage is satisfied.
const CADENCE_ESCALATE_AFTER_MS = 60 * 60 * 1000 // owner escalation after 1h
// If a collection item is still outstanding this long after the first chase, it
// escalates to the responsible person's ALLOCATED MANAGER (area-lead KPIs → the
// COO) so it's actioned quickly rather than stalling silently.
const CADENCE_MANAGER_ESCALATE_AFTER_MS = 2 * 60 * 60 * 1000 // manager escalation after 2h
// Every stage re-nudges the outstanding party on this interval until they act —
// otherwise a single overnight request that's missed would leave the board
// report stuck indefinitely with no further prompt. Collection re-chases both
// the responsible people AND their managers daily.
const CADENCE_RECHASE_EVERY_MS = 24 * 60 * 60 * 1000 // re-nudge daily
// A leadership stage (COO narrative, CEO response) auto-advances after this long
// so an unavailable COO or CEO can never hold the board report indefinitely.
// The report still goes out, noting the missing input; it can be added after.
const CADENCE_AUTO_ADVANCE_AFTER_MS = 24 * 60 * 60 * 1000 // skip a silent leader after 24h
// The daily 08:00 sweep runs a few hundred ms earlier or later each day. With an
// exact 24h comparison a run landing 1s "early" missed the threshold, so daily
// chases and 24h skips actually fired every OTHER day. This slack absorbs that.
const CADENCE_TICK_SLACK_MS = 30 * 60 * 1000
function hasElapsed(nowMs: number, sinceMs: number, intervalMs: number) {
  return nowMs - sinceMs >= intervalMs - CADENCE_TICK_SLACK_MS
}

type CadencePhase = {
  requestedAt?: string
  lastChaseAt?: string
  escalatedAt?: string
  // Collection-only: when the responsible people's managers were first brought
  // in, and when they were last re-chased.
  managerEscalatedAt?: string
  lastManagerChaseAt?: string
  // Leadership stages: set when the stage was auto-advanced past a
  // non-responding COO/CEO on timeout.
  autoAdvancedAt?: string
}
type CadenceState = {
  collection?: CadencePhase
  narrative?: CadencePhase
  response?: CadencePhase
  /** COO acceptance of non-financial sign-offs left outstanding. */
  partialClose?: PartialCloseAcceptance
  /** CEO request + blocked notice sent while the report is ungenerated. */
  ceoNotice?: CeoNoticeState
}

/** Stored COO partial-close acceptance for a week, if any. */
export async function getPartialCloseAcceptance(weekEnding: string): Promise<PartialCloseAcceptance | null> {
  const [r] = await db
    .select({ cadenceState: weeklyReports.cadenceState })
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, weekEnding))
  return ((r?.cadenceState as CadenceState | null)?.partialClose as PartialCloseAcceptance | undefined) ?? null
}

/** Record the COO's acceptance. Only adds the acceptance; no other timestamps change. */
export async function savePartialCloseAcceptance(weekEnding: string, acceptance: PartialCloseAcceptance) {
  const report = await getOrCreateReport(weekEnding)
  if (report.reportSentAt) throw new Error("This week's board report has already been sent.")
  const state: CadenceState = (report.cadenceState as CadenceState) ?? {}
  state.partialClose = acceptance
  await saveCadenceState(weekEnding, state)
}

async function saveCadenceState(weekEnding: string, state: CadenceState) {
  await db
    .update(weeklyReports)
    .set({ cadenceState: state })
    .where(eq(weeklyReports.weekEnding, weekEnding))
}

// Run one chase cycle for a phase: the first tick fires the request ONCE. A
// single owner escalation fires once after 1h if the stage is still stuck. When
// `rechaseEveryMs` is set, the request is ALSO re-sent to the responsible person
// once that interval has elapsed since the last chase, repeating until the stage
// is satisfied. Mutates `phase` in place and returns what it did this tick.
async function runChasePhase(
  phase: CadencePhase,
  now: Date,
  sendFn: () => Promise<unknown>,
  escalateFn: () => Promise<unknown>,
  rechaseEveryMs?: number,
): Promise<string[]> {
  const t = now.getTime()
  if (!phase.requestedAt) {
    phase.requestedAt = now.toISOString()
    await sendFn()
    phase.lastChaseAt = now.toISOString()
    return ["requested"]
  }
  const did: string[] = []
  // Owner escalation once, ~1h in.
  if (
    !phase.escalatedAt &&
    t - Date.parse(phase.requestedAt) >= CADENCE_ESCALATE_AFTER_MS
  ) {
    await escalateFn()
    phase.escalatedAt = now.toISOString()
    did.push("escalated")
  }
  // Repeated re-nudge to the responsible person, if this phase opts in.
  if (
    rechaseEveryMs &&
    hasElapsed(t, Date.parse(phase.lastChaseAt ?? phase.requestedAt), rechaseEveryMs)
  ) {
    await sendFn()
    phase.lastChaseAt = now.toISOString()
    did.push("re-chased")
  }
  return did.length ? did : ["waiting"]
}

// Chase everyone still outstanding on collection (repeatable — reuses the
// per-person prompt, which has NO idempotency side-effects so it can fire every
// tick).
async function chaseOutstandingCollection(weekEnding: string): Promise<number> {
  const status = await getSubmissionStatus(weekEnding)
  const contacts = await getSiteManagerContacts()
  const responsible = new Set<string>()
  for (const item of status.outstanding)
    for (const email of responsibleEmailsFor(item, contacts))
      responsible.add(email)
  let chased = 0
  for (const email of responsible) {
    const res = await sendConfirmPromptTo(email, weekEnding)
    if (res.sent) chased++
  }
  return chased
}

// Escalate still-outstanding collection to the owners (fired once, ~1h in).
async function escalateCollectionToOwners(weekEnding: string) {
  const status = await getSubmissionStatus(weekEnding)
  if (status.complete) return
  const recipients = await getCompanyRecipients()
  const owners = recipients.filter((r) =>
    ESCALATION_EMAILS.includes(r.email.toLowerCase()),
  )
  const url = appBaseUrl().replace(/\/+$/, "")
  const html = emailShell(
    `Submissions still outstanding · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">${status.outstandingCount} item${
      status.outstandingCount === 1 ? "" : "s"
    } still outstanding an hour into the close.</p>
     <p style="margin:0 0 12px;">The weekly close is blocked until these are in. Please chase the responsible managers.</p>
     ${outstandingTable(status.outstanding, weekEnding)}
     <p style="margin:16px 0;"><a href="${url}/reports/submissions" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">View submission board</a></p>`,
  )
  for (const o of owners) {
    await sendEmail({
      to: o.email,
      subject: `${status.outstandingCount} still outstanding (w/e ${fmtWeekLong(weekEnding)})`,
      html,
      kind: "cadence_escalation",
      weekEnding,
    })
  }

  // Weekly SITE CONFIRMATION is the COO's remit — escalate any site whose week
  // hasn't been signed off directly to Cosmin so he can confirm or chase.
  await escalateUnconfirmedToCosmin(weekEnding, status, recipients)
}

// Escalate outstanding weekly CONFIRMATION items to Cosmin (COO), who owns
// sign-off. Fires as part of the ~1h collection escalation (once). Best-effort:
// no-ops when nothing is awaiting confirmation or Cosmin can't be resolved.
async function escalateUnconfirmedToCosmin(
  weekEnding: string,
  status: Awaited<ReturnType<typeof getSubmissionStatus>>,
  recipients: Awaited<ReturnType<typeof getCompanyRecipients>>,
) {
  const unconfirmed = status.outstanding.filter(
    (i) => i.category === "Confirmation",
  )
  if (unconfirmed.length === 0) return

  const cosmin = recipients.find((r) =>
    r.email.toLowerCase().startsWith("cosmin@"),
  )
  if (!cosmin) return

  const url = appBaseUrl().replace(/\/+$/, "")
  const html = emailShell(
    `Weekly sign-off needed · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;">Hi ${esc(cosmin.name || "Cosmin")},</p>
     <p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">${
       unconfirmed.length
     } site${
       unconfirmed.length === 1 ? "" : "s"
     } still need this week's confirmation.</p>
     <p style="margin:0 0 12px;">As COO you own weekly sign-off. Please confirm each site below (or chase its manager) so the close isn't blocked. Each links straight to the confirmation:</p>
     ${outstandingTable(unconfirmed, weekEnding)}
     <p style="margin:16px 0;"><a href="${url}/reports/submissions" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">View submission board</a></p>`,
  )
  await sendEmail({
    to: cosmin.email,
    subject: `Sign-off needed: ${unconfirmed.length} site${
      unconfirmed.length === 1 ? "" : "s"
    } unconfirmed (w/e ${fmtWeekLong(weekEnding)})`,
    html,
    kind: "cadence_escalation",
    weekEnding,
  })
  // Personal Chat ping to Cosmin, landing on the first site's confirmation.
  await sendChatDm(cosmin.email, {
    title: `Weekly sign-off needed · w/e ${fmtWeekLong(weekEnding)}`,
    intro: `${unconfirmed.length} site${
      unconfirmed.length === 1 ? " is" : "s are"
    } still awaiting your weekly confirmation. Please confirm or chase the manager.`,
    lines: unconfirmed.map((i) => `${i.label} — ${i.detail}`),
    button: { text: "Confirm now", url: deepLinkFor(unconfirmed[0], weekEnding) },
    tone: "urgent",
    mentionEmail: cosmin.email,
  })
}

// Map each active person's email → their ALLOCATED manager's email, so an
// outstanding item's responsible person can be escalated to the right manager.
// Two simple reads (no self-join): person→managerUserId, then id→email.
async function getManagerEmailByPerson(): Promise<Map<string, string>> {
  const [barberRows, userRows] = await Promise.all([
    db
      .select({ email: userTable.email, managerUserId: barbers.managerUserId })
      .from(barbers)
      .innerJoin(userTable, eq(userTable.id, barbers.userId))
      .where(eq(barbers.active, true)),
    db.select({ id: userTable.id, email: userTable.email }).from(userTable),
  ])
  const emailById = new Map(
    userRows.map((u) => [u.id, u.email.toLowerCase()] as const),
  )
  const map = new Map<string, string>()
  for (const b of barberRows) {
    if (!b.email || !b.managerUserId) continue
    const mgr = emailById.get(b.managerUserId)
    if (mgr) map.set(b.email.toLowerCase(), mgr)
  }
  return map
}

// The ALLOCATED MANAGER(s) an outstanding item should escalate to. Group-level
// KPI areas (Marketing/HR/Training) are owned by an area lead who reports to the
// COO. Site-scoped work escalates to that site manager's own allocated manager,
// falling back to the COO when none is recorded.
function escalationManagerEmailsFor(
  item: SubmissionItem,
  contacts: Map<number, { emails: string[] }>,
  managerByPerson: Map<string, string>,
): string[] {
  if (item.siteId == null && item.category === "KPI") return [COO_EMAIL]
  const managers = new Set<string>()
  for (const email of responsibleEmailsFor(item, contacts)) {
    managers.add(managerByPerson.get(email.toLowerCase()) ?? COO_EMAIL)
  }
  if (managers.size === 0) managers.add(COO_EMAIL)
  return [...managers]
}

// Escalate still-outstanding collection to each responsible person's ALLOCATED
// MANAGER (area-lead KPIs → the COO). Fires ~2h in, then daily. Groups items by
// manager so each gets one email listing exactly what their team still owes.
// Best-effort; returns how many managers were emailed.
async function escalateCollectionToManagers(weekEnding: string): Promise<number> {
  const status = await getSubmissionStatus(weekEnding)
  if (status.complete) return 0
  const [contacts, managerByPerson] = await Promise.all([
    getSiteManagerContacts(),
    getManagerEmailByPerson(),
  ])

  const byManager = new Map<string, SubmissionItem[]>()
  for (const item of status.outstanding) {
    for (const mgr of escalationManagerEmailsFor(item, contacts, managerByPerson)) {
      const key = mgr.toLowerCase()
      const list = byManager.get(key) ?? []
      list.push(item)
      byManager.set(key, list)
    }
  }

  const url = appBaseUrl().replace(/\/+$/, "")
  let sent = 0
  for (const [managerEmail, items] of byManager) {
    const one = items.length === 1
    const html = emailShell(
      `Action needed from your team · w/e ${fmtWeekLong(weekEnding)}`,
      `<p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">${items.length} item${
        one ? "" : "s"
      } your team is responsible for ${one ? "is" : "are"} still outstanding and blocking this week's board report.</p>
       <p style="margin:0 0 12px;">This has been outstanding for over two hours. As their manager, please make sure it's actioned now — tap each item to go straight to the page that resolves it:</p>
       ${outstandingTable(items, weekEnding)}
       <p style="margin:16px 0;"><a href="${url}/reports/submissions" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">View submission board</a></p>`,
    )
    const res = await sendEmail({
      to: managerEmail,
      subject: `Action your team: ${items.length} outstanding (w/e ${fmtWeekLong(weekEnding)})`,
      html,
      kind: "cadence_escalation",
      weekEnding,
    })
    if (res.ok) sent++
    // Best-effort in-domain Chat ping to the manager.
    await chatDmOutstanding(managerEmail, items, weekEnding)
  }
  return sent
}

// Collection is chased differently from the single-recipient leadership stages:
// several people are responsible, so we chase each of them, escalate to the
// OWNERS after 1h, escalate to each responsible person's ALLOCATED MANAGER after
// 2h, and thereafter re-chase BOTH the people and their managers daily until
// everything is in. Mutates `phase` in place; returns what it did this tick.
async function runCollectionChase(
  phase: CadencePhase,
  now: Date,
  weekEnding: string,
): Promise<string[]> {
  const t = now.getTime()
  if (!phase.requestedAt) {
    phase.requestedAt = now.toISOString()
    await chaseOutstandingCollection(weekEnding)
    phase.lastChaseAt = now.toISOString()
    return ["requested"]
  }
  const did: string[] = []
  const since = Date.parse(phase.requestedAt)
  // Owner escalation once, ~1h in.
  if (!phase.escalatedAt && t - since >= CADENCE_ESCALATE_AFTER_MS) {
    await escalateCollectionToOwners(weekEnding)
    phase.escalatedAt = now.toISOString()
    did.push("escalated-owners")
  }
  // Manager escalation once, ~2h in.
  if (!phase.managerEscalatedAt && t - since >= CADENCE_MANAGER_ESCALATE_AFTER_MS) {
    await escalateCollectionToManagers(weekEnding)
    phase.managerEscalatedAt = now.toISOString()
    phase.lastManagerChaseAt = now.toISOString()
    did.push("escalated-managers")
  }
  // Daily re-chase of the responsible people.
  if (
    hasElapsed(t, Date.parse(phase.lastChaseAt ?? phase.requestedAt), CADENCE_RECHASE_EVERY_MS)
  ) {
    await chaseOutstandingCollection(weekEnding)
    phase.lastChaseAt = now.toISOString()
    did.push("re-chased")
  }
  // Daily re-chase of the managers, once they've been brought in.
  if (
    phase.managerEscalatedAt &&
    hasElapsed(
      t,
      Date.parse(phase.lastManagerChaseAt ?? phase.managerEscalatedAt),
      CADENCE_RECHASE_EVERY_MS,
    )
  ) {
    await escalateCollectionToManagers(weekEnding)
    phase.lastManagerChaseAt = now.toISOString()
    did.push("re-chased-managers")
  }
  return did.length ? did : ["waiting"]
}

// A leadership stage timed out and is being auto-advanced. Tell the owners AND
// the person who was skipped that the board report proceeded without their
// input — so it's visible and they can add it (it stays editable on the report
// page for the record).
async function notifyStageAutoAdvanced(
  weekEnding: string,
  stageLabel: string,
  skippedEmail: string,
) {
  const url = appBaseUrl().replace(/\/+$/, "")
  const to = [...new Set([...ESCALATION_EMAILS, skippedEmail.toLowerCase()])]
  const html = emailShell(
    `Board report proceeding without ${stageLabel} · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;">The <strong>${esc(stageLabel)}</strong> wasn't submitted within 24 hours, so the weekly board report is going ahead without it — an absent COO or CEO no longer holds the report.</p>
     <p style="margin:0 0 12px;">The report notes the missing input. You can still add it on the report page for the record.</p>
     <p style="margin:16px 0;"><a href="${url}/reports/${weekEnding}#leadership-input" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Open the report</a></p>`,
  )
  for (const email of to) {
    await sendEmail({
      to: email,
      subject: `Board report proceeding without ${stageLabel} (w/e ${fmtWeekLong(weekEnding)})`,
      html,
      kind: "cadence_auto_advance",
      weekEnding,
      ceoOwned: email === skippedEmail.toLowerCase() && email === CEO_EMAIL,
    })
  }
}

// Owner override: force the board report out now, skipping any pending COO/CEO
// input, without waiting for the 24h auto-advance. Ensures the analysis (and a
// best-effort AI wrap) exist first so the report is still meaningful. Idempotent
// via reportSentAt.
export async function forceSendBoardReport(weekEnding = currentWeekEnding()) {
  const [existing] = await db
    .select()
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, weekEnding))
  if (existing?.reportSentAt) return { alreadySent: true as const }

  // The analysis persists overallRag/overallPct + analysisRunAt; run it if it
  // somehow hasn't happened, so the forced report isn't blank.
  if (!existing?.analysisRunAt) await runAnalysis(weekEnding)

  const [afterAnalysis] = await db
    .select()
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, weekEnding))
  if (!afterAnalysis?.finalAnalysisAt) {
    const final = await synthesiseFinalReview(weekEnding)
    if (final) {
      await db
        .update(weeklyReports)
        .set({ finalAnalysis: final, finalAnalysisAt: new Date() })
        .where(eq(weeklyReports.weekEnding, weekEnding))
    }
  }
  return await sendBoardReport(weekEnding)
}

// Email the owners that a leadership stage (COO/CEO) has been outstanding over
// an hour and is blocking the board report.
async function escalateStalledStageToOwners(
  weekEnding: string,
  who: "COO narrative (Cosmin)" | "CEO response (Martin)",
) {
  const recipients = await getCompanyRecipients()
  const owners = recipients.filter((r) =>
    ESCALATION_EMAILS.includes(r.email.toLowerCase()),
  )
  const url = appBaseUrl().replace(/\/+$/, "")
  const html = emailShell(
    `Board report blocked · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">The weekly board report is waiting on the ${who}.</p>
     <p style="margin:0 0 12px;">It has been outstanding for over an hour. The consolidated report to the company cannot go out until it is added.</p>
     <p style="margin:16px 0;"><a href="${url}/reports/${weekEnding}#leadership-input" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Open the report</a></p>`,
  )
  for (const o of owners) {
    await sendEmail({
      to: o.email,
      subject: `Board report blocked: ${who} outstanding (w/e ${fmtWeekLong(weekEnding)})`,
      html,
      kind: "cadence_escalation",
      weekEnding,
    })
  }
  await sendSpaceChat("executive", {
    title: `Board report blocked · w/e ${fmtWeekLong(weekEnding)}`,
    intro: `Waiting on the ${who} for over an hour — the company board report can't send until it's added.`,
    lines: [],
    button: {
      text: "Open the report",
      url: `${url}/reports/${weekEnding}#leadership-input`,
    },
    tone: "urgent",
  })
}

// The CEO's own blocked notice. Same sender and style as the owner "Board report
// blocked" escalation, but a CEO-owned kind so the no-chase guard keeps it.
async function sendCeoBlockedNotice(weekEnding: string, blockers: string[]) {
  const url = appBaseUrl().replace(/\/+$/, "")
  const list = blockers.map((b) => `<li>${esc(b)}</li>`).join("")
  const html = emailShell(
    `Board report blocked · w/e ${fmtWeekLong(weekEnding)}`,
    `<p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">This week's board report has not been generated.</p>
     <p style="margin:0 0 8px;">Still outstanding:</p>
     <ul style="margin:0 0 12px;padding-left:18px;">${list}</ul>
     <p style="margin:0 0 12px;">You'll get this notice daily until the report is sent.</p>
     <p style="margin:16px 0;"><a href="${url}/reports/${weekEnding}#leadership-input" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Open the report</a></p>`,
  )
  return sendEmail({
    to: CEO_EMAIL,
    subject: `Board report blocked: ${blockedSubjectSummary(blockers)} outstanding (w/e ${fmtWeekLong(weekEnding)})`,
    html,
    kind: "board_report_blocked",
    weekEnding,
    ceoOwned: true,
  })
}

async function notifyCeoWhileReportUngenerated(
  weekEnding: string,
  report: Awaited<ReturnType<typeof getOrCreateReport>>,
  state: CadenceState,
  outstanding: SubmissionItem[],
  now: Date,
): Promise<void> {
  const plan = planCeoNotices({
    weekEnding,
    now,
    report,
    outstanding,
    partialClose: state.partialClose,
    chainRequestedAt: state.response?.requestedAt,
    state: state.ceoNotice ?? {},
  })
  if (!plan.sendRequest && !plan.sendBlocked) return
  state.ceoNotice ??= {}
  if (plan.sendRequest) {
    await requestMartinResponse(weekEnding)
    state.ceoNotice.lastRequestAt = now.toISOString()
  }
  if (plan.sendBlocked) {
    await sendCeoBlockedNotice(weekEnding, plan.blockers)
    state.ceoNotice.lastBlockedAt = now.toISOString()
  }
  await saveCadenceState(weekEnding, state)
}

// The orchestrator. One forward step per tick where a gate is newly satisfied;
// otherwise chase the current in-flight stage. Idempotent + safe to call every
// 30 min.
export async function advanceWeeklyCadence(weekEnding = mostRecentWeekEnding()) {
  const report = await getOrCreateReport(weekEnding)
  if (report.reportSentAt) return { stage: "sent", done: true }

  const now = new Date()
  const state: CadenceState = (report.cadenceState as CadenceState) ?? {}

  // STAGE 0 — collection. Dominant activity: chase until everything is in.
  const status = await getSubmissionStatus(weekEnding)
  // Financial items always block. Non-financial items block unless the COO
  // accepted them as outstanding (they are then reported as "not signed off").
  const gate = evaluateGeneration(status.outstanding, state.partialClose)

  // From Saturday evening the CEO is emailed while the report is ungenerated,
  // whatever stage it is stuck at. Runs before the stage gates so a week stuck
  // in collection still reaches him.
  await notifyCeoWhileReportUngenerated(weekEnding, report, state, status.outstanding, now)

  if (!status.complete && !gate.canGenerate) {
    state.collection ??= {}
    const did = await runCollectionChase(state.collection, now, weekEnding)
    await saveCadenceState(weekEnding, state)
    return { stage: "collecting", outstanding: status.outstandingCount, did }
  }
  if (!report.collectionCompleteAt) {
    await db
      .update(weeklyReports)
      .set({ collectionCompleteAt: now })
      .where(eq(weeklyReports.weekEnding, weekEnding))
  }

  // STAGE 1 — upfront AI analysis (once; degrades to a data table on AI failure).
  if (!report.analysisRunAt) {
    await runAnalysis(weekEnding)
    return { stage: "analysis-run" }
  }

  // STAGE 2 — COO narrative. Request + chase, but auto-advance after 24h so an
  // unavailable COO can't hold the board report indefinitely.
  if (!report.cosminNarrativeAt) {
    state.narrative ??= {}
    const requestedMs = state.narrative.requestedAt
      ? Date.parse(state.narrative.requestedAt)
      : null
    if (
      requestedMs != null &&
      hasElapsed(now.getTime(), requestedMs, CADENCE_AUTO_ADVANCE_AFTER_MS)
    ) {
      // Stamp the timestamp (leaving the narrative text null so the report notes
      // it as missing) and move on. The COO can still add it afterwards.
      await db
        .update(weeklyReports)
        .set({ cosminNarrativeAt: now })
        .where(eq(weeklyReports.weekEnding, weekEnding))
      state.narrative.autoAdvancedAt = now.toISOString()
      await saveCadenceState(weekEnding, state)
      await notifyStageAutoAdvanced(weekEnding, "COO narrative (Cosmin)", COO_EMAIL)
      return { stage: "coo-auto-advanced" }
    }
    const did = await runChasePhase(
      state.narrative,
      now,
      () => requestCosminNarrative(weekEnding),
      () => escalateStalledStageToOwners(weekEnding, "COO narrative (Cosmin)"),
      CADENCE_RECHASE_EVERY_MS,
    )
    await saveCadenceState(weekEnding, state)
    return { stage: "awaiting-coo", did }
  }

  // STAGE 3 — CEO response. Request + chase, but auto-advance after 24h so an
  // unavailable CEO can't hold the board report indefinitely.
  if (!report.martinResponseAt) {
    state.response ??= {}
    const requestedMs = state.response.requestedAt
      ? Date.parse(state.response.requestedAt)
      : null
    if (
      requestedMs != null &&
      hasElapsed(now.getTime(), requestedMs, CADENCE_AUTO_ADVANCE_AFTER_MS)
    ) {
      await db
        .update(weeklyReports)
        .set({ martinResponseAt: now })
        .where(eq(weeklyReports.weekEnding, weekEnding))
      state.response.autoAdvancedAt = now.toISOString()
      await saveCadenceState(weekEnding, state)
      await notifyStageAutoAdvanced(weekEnding, "CEO response (Martin)", CEO_EMAIL)
      return { stage: "ceo-auto-advanced" }
    }
    const did = await runChasePhase(
      state.response,
      now,
      () => requestMartinResponse(weekEnding),
      () => escalateStalledStageToOwners(weekEnding, "CEO response (Martin)"),
      CADENCE_RECHASE_EVERY_MS,
    )
    await saveCadenceState(weekEnding, state)
    return { stage: "awaiting-ceo", did }
  }

  // STAGE 4 — final AI wrap-around. Waits (retries next tick) if AI unavailable,
  // so the report never sends without the synthesis.
  if (!report.finalAnalysisAt) {
    const final = await synthesiseFinalReview(weekEnding)
    if (!final)
      return {
        stage: "wrap-pending",
        note: "AI wrap-around unavailable; will retry next tick",
      }
    await db
      .update(weeklyReports)
      .set({ finalAnalysis: final, finalAnalysisAt: now })
      .where(eq(weeklyReports.weekEnding, weekEnding))
    return { stage: "wrap-done" }
  }

  // STAGE 5 — consolidated board report to all @company. Only reached once the
  // whole chain is complete.
  await sendBoardReport(weekEnding)
  return { stage: "sent", done: true }
}

// Read-only view of where the cadence currently is (no sends, no writes).
export async function getCadenceStatus(weekEnding = mostRecentWeekEnding()) {
  const [report] = await db
    .select()
    .from(weeklyReports)
    .where(eq(weeklyReports.weekEnding, weekEnding))
  const status = await getSubmissionStatus(weekEnding)
  const stage = report?.reportSentAt
    ? "sent"
    : !status.complete
      ? "collecting"
      : !report?.analysisRunAt
        ? "analysis"
        : !report?.cosminNarrativeAt
          ? "awaiting-coo"
          : !report?.martinResponseAt
            ? "awaiting-ceo"
            : !report?.finalAnalysisAt
              ? "wrap-around"
              : "ready-to-send"
  return {
    weekEnding,
    stage,
    complete: status.complete,
    outstandingCount: status.outstandingCount,
    analysisRunAt: report?.analysisRunAt ?? null,
    cosminNarrativeAt: report?.cosminNarrativeAt ?? null,
    martinResponseAt: report?.martinResponseAt ?? null,
    finalAnalysisAt: report?.finalAnalysisAt ?? null,
    reportSentAt: report?.reportSentAt ?? null,
    cadenceState: (report?.cadenceState as CadenceState) ?? {},
  }
}

// Outside the Sat–Mon cadence window the 30-min ticks stop, so a report still
// blocked on Monday afternoon would otherwise go silent. This daily sweep keeps
// every started-but-unsent report escalating until it is sent: it re-runs the
// cadence for each (daily re-chase of the responsible people AND their allocated
// managers, COO/CEO 24h auto-advance, onward to send), then emails the owners one
// summary of exactly what is still blocking each report.
const STALLED_LOOKBACK_DAYS = 56
const STALLED_MIN_AGE_MS = 24 * 60 * 60 * 1000
const STALLED_MAX_STEPS_PER_WEEK = 8
// Cadence results that mean "progressed — try the next stage now".
const PROGRESS_STAGES = new Set([
  "analysis-run",
  "coo-auto-advanced",
  "ceo-auto-advanced",
  "wrap-done",
])

const STALLED_STAGE_LABEL: Record<string, string> = {
  collecting: "Waiting on submissions",
  analysis: "Waiting on AI analysis",
  "awaiting-coo": "Waiting on COO narrative",
  "awaiting-ceo": "Waiting on CEO response",
  "wrap-around": "Waiting on AI wrap-up",
  "ready-to-send": "Ready to send",
}

type StalledReport = {
  weekEnding: string
  stage: string
  items: SubmissionItem[]
  // Leadership stages: when the COO/CEO was first asked.
  requestedAt?: string
}

// A leadership request younger than this isn't "blocked" — it was just sent
// (often by this same sweep, seconds earlier), so it's left out of the digest.
const STALLED_FRESH_REQUEST_MS = 12 * 60 * 60 * 1000

function fmtUkDay(ms: number) {
  return new Date(ms).toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

async function notifyOwnersOfStalledReports(blocked: StalledReport[]) {
  const url = appBaseUrl().replace(/\/+$/, "")
  const sections = blocked
    .map((b) => {
      const label = STALLED_STAGE_LABEL[b.stage] ?? b.stage
      const leader =
        b.stage === "awaiting-coo"
          ? "Cosmin (COO)"
          : b.stage === "awaiting-ceo"
            ? "Martin (CEO)"
            : null
      const reqMs = b.requestedAt ? Date.parse(b.requestedAt) : null
      const detail =
        b.items.length > 0
          ? outstandingTable(b.items, b.weekEnding)
          : leader && reqMs != null
            ? `<p style="margin:0 0 8px;">${esc(leader)} was asked on ${esc(fmtUkDay(reqMs))} and is chased daily. If it's still missing, the report goes ahead without it at the daily check on ${esc(fmtUkDay(reqMs + CADENCE_AUTO_ADVANCE_AFTER_MS))}.</p>`
            : `<p style="margin:0 0 8px;">The next automatic step runs at the daily check.</p>`
      return `<h3 style="margin:20px 0 6px;font-size:15px;">w/e ${esc(fmtWeekLong(b.weekEnding))} — ${esc(label)}</h3>
        ${detail}
        <p style="margin:8px 0 0;"><a href="${url}/reports/${b.weekEnding}" style="color:#111827;font-weight:600;">Open report (owners can send it now)</a></p>`
    })
    .join("")
  const n = blocked.length
  const html = emailShell(
    `${n} board report${n === 1 ? "" : "s"} still blocked`,
    `<p style="margin:0 0 12px;color:#b91c1c;font-weight:600;">${n} weekly board report${
      n === 1 ? " is" : "s are"
    } still not sent. Whoever owes the missing input is chased daily until it's in.</p>
     <p style="margin:0 0 12px;">You'll get this summary daily until each report is sent. Resolve the items below, or send the report now from its page.</p>
     ${sections}`,
  )
  for (const email of ESCALATION_EMAILS) {
    await sendEmail({
      to: email,
      subject: `${n} board report${n === 1 ? "" : "s"} still blocked — action needed`,
      html,
      kind: "cadence_stalled_digest",
      weekEnding: blocked[0].weekEnding,
    })
  }
}

export async function escalateStalledReports(now = new Date()) {
  const since = new Date(now.getTime() - STALLED_LOOKBACK_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10)
  const rows = await db
    .select({
      weekEnding: weeklyReports.weekEnding,
      remindersSentAt: weeklyReports.remindersSentAt,
    })
    .from(weeklyReports)
    .where(
      and(
        isNull(weeklyReports.reportSentAt),
        isNotNull(weeklyReports.remindersSentAt),
        gte(weeklyReports.weekEnding, since),
      ),
    )
  // Only reports whose cadence started over a day ago — never pre-empt a
  // Saturday close that is still running inside its window.
  const stalled = rows.filter(
    (r) =>
      r.remindersSentAt &&
      now.getTime() - r.remindersSentAt.getTime() >= STALLED_MIN_AGE_MS,
  )

  const blocked: StalledReport[] = []
  const results: { weekEnding: string; stages: string[] }[] = []
  for (const r of stalled) {
    const stages: string[] = []
    for (let i = 0; i < STALLED_MAX_STEPS_PER_WEEK; i++) {
      const res = await advanceWeeklyCadence(r.weekEnding)
      stages.push(res.stage)
      if (!PROGRESS_STAGES.has(res.stage)) break
    }
    results.push({ weekEnding: r.weekEnding, stages })

    const cs = await getCadenceStatus(r.weekEnding)
    if (cs.stage === "sent") continue
    const requestedAt =
      cs.stage === "awaiting-coo"
        ? cs.cadenceState.narrative?.requestedAt
        : cs.stage === "awaiting-ceo"
          ? cs.cadenceState.response?.requestedAt
          : undefined
    if (
      requestedAt &&
      now.getTime() - Date.parse(requestedAt) < STALLED_FRESH_REQUEST_MS
    )
      continue
    const items =
      cs.stage === "collecting"
        ? (await getSubmissionStatus(r.weekEnding)).outstanding
        : []
    blocked.push({ weekEnding: r.weekEnding, stage: cs.stage, items, requestedAt })
  }

  if (blocked.length > 0) await notifyOwnersOfStalledReports(blocked)
  return {
    swept: stalled.length,
    blocked: blocked.map((b) => ({
      weekEnding: b.weekEnding,
      stage: b.stage,
      outstanding: b.items.length,
    })),
    results,
  }
}

export const STEPS = {
  reminders: remindUsers,
  "submission-alert": submissionAlert,
  "confirmation-prompt": confirmationPrompt,
  "escalate-unconfirmed": escalateUnconfirmed,
  analysis: runAnalysis,
  "cosmin-narrative": requestCosminNarrative,
  "board-report": sendBoardReport,
  "martin-response": requestMartinResponse,
  cadence: advanceWeeklyCadence,
  "stalled-reports": () => escalateStalledReports(),
  "brand-rtb": sendBrandRtbSummary,
  "red-action-reminders": remindRedActionOwners,
  "raid-ai-analysis": raidAiAnalysis,
  escalate: runDailyEscalation,
  "raid-enforce": async () => (await import("@/lib/raid-enforcement")).runRaidEnforcement(),
  "daily-exceptions": async () => (await import("@/lib/daily-exceptions")).runDailyExceptionCheck(),
} as const

export type StepName = keyof typeof STEPS
