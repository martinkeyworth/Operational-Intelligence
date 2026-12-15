import "server-only"
import { desc, eq, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { actions, governanceEvents, user } from "@/lib/db/schema"
import { sendEmail, emailShell } from "@/lib/email"
import { CEO_EMAIL } from "@/lib/access-types"
import { defaultOwnerEmailForArea } from "@/lib/area-owners"
import { appUrl } from "@/lib/hr-notify"
import {
  daysOverdue,
  duplicateKey,
  escalationLevelFor,
  gapsFor,
  isOpenStatus,
  LEVEL_LABEL,
  nextReviewFor,
  recipientsFor,
  type EscalationLevel,
} from "@/lib/raid-enforcement-shared"

function londonTodayIso(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now)
}

/** Append a governance change to the Activity log. Never throws. */
export async function logGovernanceEvent(e: {
  entity: string
  entityId?: number | null
  action: string
  summary: string
  functionArea?: string | null
  actor?: { id: string | null; name: string } | null
}): Promise<void> {
  try {
    await db.insert(governanceEvents).values({
      entity: e.entity,
      entityId: e.entityId ?? null,
      action: e.action,
      summary: e.summary.slice(0, 500),
      functionArea: e.functionArea ?? null,
      actorUserId: e.actor?.id ?? null,
      actorName: e.actor?.name ?? "System",
    })
  } catch (err) {
    console.error("[governance] event log failed", err)
  }
}

export type GovernanceEventRow = {
  id: number
  entity: string
  entityId: number | null
  action: string
  summary: string
  functionArea: string | null
  actorName: string
  createdAt: string
}

export async function getGovernanceEvents(limit = 100): Promise<GovernanceEventRow[]> {
  const rows = await db
    .select()
    .from(governanceEvents)
    .orderBy(desc(governanceEvents.createdAt))
    .limit(limit)
  return rows.map((r) => ({
    id: r.id,
    entity: r.entity,
    entityId: r.entityId,
    action: r.action,
    summary: r.summary,
    functionArea: r.functionArea,
    actorName: r.actorName,
    createdAt: r.createdAt.toISOString(),
  }))
}

type Line = {
  id: number
  title: string
  area: string
  owner: string
  dueDate: string | null
  daysOverdue: number
  level: EscalationLevel
  gaps: string[]
}

export type EnforcementResult = {
  checked: number
  gaps: number
  escalatedLead: number
  escalatedCeo: number
  duplicatesFlagged: number
  emails: number
}

/**
 * Daily RAID enforcement. For every open item: flags missing owner/due date to
 * the owner (or the area's accountable lead), escalates >7 days overdue to the
 * lead and >14 days to the CEO, records lastChasedAt/escalationLevel/next
 * review, and flags likely duplicates for a merge decision (never deletes).
 */
export async function runRaidEnforcement(now = new Date()): Promise<EnforcementResult> {
  const today = londonTodayIso(now)
  const rows = await db
    .select()
    .from(actions)
    .where(inArray(actions.status, ["Open", "In Progress"]))
  const users = await db.select({ id: user.id, email: user.email, name: user.name }).from(user)
  const emailById = new Map(users.map((u) => [u.id, u.email.toLowerCase()]))
  const nameById = new Map(users.map((u) => [u.id, u.name]))

  const byRecipient = new Map<string, Line[]>()
  const result: EnforcementResult = {
    checked: rows.length,
    gaps: 0,
    escalatedLead: 0,
    escalatedCeo: 0,
    duplicatesFlagged: 0,
    emails: 0,
  }

  // Duplicate flagging: same normalised title → later ids point at the earliest.
  const firstByKey = new Map<string, number>()
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    const k = duplicateKey(r.title)
    const first = firstByKey.get(k)
    if (first === undefined) {
      firstByKey.set(k, r.id)
    } else if (r.duplicateOfId !== first) {
      await db.update(actions).set({ duplicateOfId: first }).where(eq(actions.id, r.id))
      await logGovernanceEvent({
        entity: "action",
        entityId: r.id,
        action: "duplicate-flagged",
        summary: `#${r.id} "${r.title}" flagged as a possible duplicate of #${first} — review and merge`,
        functionArea: r.functionArea,
      })
      result.duplicatesFlagged++
    }
  }

  for (const r of rows) {
    if (!isOpenStatus(r.status)) continue
    const gaps = gapsFor({ ownerUserId: r.ownerUserId, owner: r.owner, dueDate: r.dueDate })
    const level = escalationLevelFor(r.dueDate, today)
    const overdue = daysOverdue(r.dueDate, today)
    if (gaps.length) result.gaps++
    if (level === 1) result.escalatedLead++
    if (level === 2) result.escalatedCeo++

    const ownerEmail = r.ownerUserId ? emailById.get(r.ownerUserId) ?? null : null
    const recipients = recipientsFor({
      level,
      hasGaps: gaps.length > 0,
      ownerEmail,
      leadEmail: defaultOwnerEmailForArea(r.functionArea),
      ceoEmail: CEO_EMAIL,
    })

    const line: Line = {
      id: r.id,
      title: r.title,
      area: r.functionArea,
      owner: (r.ownerUserId && nameById.get(r.ownerUserId)) || r.owner || "Unassigned",
      dueDate: r.dueDate,
      daysOverdue: overdue,
      level,
      gaps,
    }
    for (const to of recipients) {
      const list = byRecipient.get(to) ?? []
      list.push(line)
      byRecipient.set(to, list)
    }

    const levelChanged = level !== r.escalationLevel
    await db
      .update(actions)
      .set({
        escalationLevel: level,
        nextReviewDate: nextReviewFor(r.nextReviewDate, r.dueDate, today),
        ...(recipients.length ? { lastChasedAt: now } : {}),
        ...(level > 0
          ? {
              escalated: true,
              autoEscalated: true,
              escalationReason: `${LEVEL_LABEL[level]} — ${overdue} days overdue`,
            }
          : {}),
      })
      .where(eq(actions.id, r.id))
    if (levelChanged && level > 0) {
      await logGovernanceEvent({
        entity: "action",
        entityId: r.id,
        action: level === 2 ? "escalated-ceo" : "escalated-lead",
        summary: `#${r.id} "${r.title}" ${LEVEL_LABEL[level].toLowerCase()} (${overdue} days overdue)`,
        functionArea: r.functionArea,
      })
    }
  }

  for (const [to, lines] of byRecipient) {
    const res = await sendEmail({
      to,
      subject: `RAID chase: ${lines.length} item${lines.length === 1 ? "" : "s"} need action`,
      kind: "raid_enforcement",
      html: emailShell(
        "RAID items needing action",
        `<p>These open RAID items are missing an owner or due date, or are overdue and escalated.</p>
        <table style="width:100%;border-collapse:collapse;font-size:13px">
          <tr><th align="left">Item</th><th align="left">Owner</th><th align="left">Due</th><th align="left">Status</th></tr>
          ${lines
            .map(
              (l) => `<tr>
              <td style="padding:4px 0">#${l.id} ${escapeHtml(l.title)}<br/><span style="color:#6b7280">${escapeHtml(l.area)}</span></td>
              <td>${escapeHtml(l.owner)}</td>
              <td>${l.dueDate ?? "<b>No due date</b>"}</td>
              <td>${[
                l.level > 0 ? `${LEVEL_LABEL[l.level]} (${l.daysOverdue}d overdue)` : "",
                l.gaps.includes("no-owner") ? "<b>No owner</b>" : "",
              ]
                .filter(Boolean)
                .join("<br/>") || "Due date needed"}</td>
            </tr>`,
            )
            .join("")}
        </table>
        <p><a href="${appUrl("/governance?tab=actions")}">Open the register</a></p>`,
      ),
    })
    if (res.ok) result.emails++
  }

  return result
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string)
}

export type EscalatedItem = {
  id: number
  title: string
  functionArea: string
  owner: string
  dueDate: string | null
  daysOverdue: number
  level: EscalationLevel
  lastChasedAt: string | null
  nextReviewDate: string | null
}

/** Items at escalation level 1+ for the Leadership overview, worst first. */
export async function getEscalatedItems(): Promise<EscalatedItem[]> {
  const today = londonTodayIso()
  const rows = await db
    .select()
    .from(actions)
    .where(inArray(actions.status, ["Open", "In Progress"]))
  const users = await db.select({ id: user.id, name: user.name }).from(user)
  const nameById = new Map(users.map((u) => [u.id, u.name]))
  return rows
    .map((r) => ({
      id: r.id,
      title: r.title,
      functionArea: r.functionArea,
      owner: (r.ownerUserId && nameById.get(r.ownerUserId)) || r.owner || "Unassigned",
      dueDate: r.dueDate,
      daysOverdue: daysOverdue(r.dueDate, today),
      level: escalationLevelFor(r.dueDate, today),
      lastChasedAt: r.lastChasedAt ? r.lastChasedAt.toISOString() : null,
      nextReviewDate: r.nextReviewDate,
    }))
    .filter((r) => r.level > 0)
    .sort((a, b) => b.daysOverdue - a.daysOverdue)
}
