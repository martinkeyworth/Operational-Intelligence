import "server-only"
import { and, eq, gte } from "drizzle-orm"
import { db } from "@/lib/db"
import { automationNudges, ruleChangeProposals, ruleWatchSources } from "@/lib/db/schema"
import { automationJobBlock } from "@/lib/automation-schema"
import { currentRuleValues, getExceptionLines, londonToday } from "@/lib/automation"
import { buildProposal, contentApiText, htmlToText, parseRule, stableHash, type RuleKind } from "@/lib/rules-watch-shared"
import { groupByOwner, resolveDigestGroups, shouldNudge } from "@/lib/exceptions-shared"
import { PROGRAMME_LEAD } from "@/lib/lead-routing-shared"
import { isOutboundHold } from "@/lib/outbound-hold"
import { sendEmail } from "@/lib/email"

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)

/** GOV.UK watcher: fetch each source, and raise a proposal (never apply) when a value changes. */
async function runRulesWatch(today: string) {
  const sources = await db.select().from(ruleWatchSources)
  const out: { key: string; status: string }[] = []
  for (const s of sources) {
    try {
      const apiUrl = s.url.replace("https://www.gov.uk/", "https://www.gov.uk/api/content/")
      const res = await fetch(apiUrl, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000) })
      const text = res.ok ? contentApiText(await res.json()) : htmlToText(await (await fetch(s.url, { signal: AbortSignal.timeout(15000) })).text())
      const hash = stableHash(text)
      let status = "unchanged"
      if (hash !== s.lastHash) {
        const kind = s.ruleKind as RuleKind
        const draft = buildProposal(kind, parseRule(kind, text), await currentRuleValues(kind, today))
        if (draft) {
          const [existing] = await db
            .select({ id: ruleChangeProposals.id })
            .from(ruleChangeProposals)
            .where(and(eq(ruleChangeProposals.contentHash, draft.contentHash), eq(ruleChangeProposals.ruleKind, kind)))
            .limit(1)
          if (!existing) {
            await db.insert(ruleChangeProposals).values({
              ruleKind: kind,
              sourceKey: s.key,
              sourceUrl: s.url,
              sourceTitle: s.title,
              effectiveFrom: draft.effectiveFrom,
              oldValues: draft.oldValues,
              newValues: draft.newValues,
              impactSummary: draft.impactSummary,
              contentHash: draft.contentHash,
            })
            status = "proposed"
          } else status = "changed-known"
        } else status = "changed-no-values"
      }
      await db
        .update(ruleWatchSources)
        .set({ lastCheckedAt: new Date(), lastHash: hash, lastStatus: status, lastError: null })
        .where(eq(ruleWatchSources.id, s.id))
      out.push({ key: s.key, status })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      await db.update(ruleWatchSources).set({ lastCheckedAt: new Date(), lastStatus: "error", lastError: msg.slice(0, 300) }).where(eq(ruleWatchSources.id, s.id))
      out.push({ key: s.key, status: "error" })
    }
  }
  return out
}

/** One exceptions digest per owner, capped by shouldNudge (24h gap, 3 per week). */
async function runExceptionNudges(today: string) {
  const groups = resolveDigestGroups(groupByOwner(await getExceptionLines(today), today), {
    email: PROGRAMME_LEAD.email,
    name: PROGRAMME_LEAD.name,
  })
  const since = new Date(Date.now() - 7 * 86400000)
  const recent = await db
    .select({ recipient: automationNudges.recipient, sentAt: automationNudges.sentAt })
    .from(automationNudges)
    .where(and(eq(automationNudges.nudgeKey, "exceptions-digest"), gte(automationNudges.sentAt, since)))
  const base = process.env.BETTER_AUTH_URL ?? ""
  let sent = 0
  const skipped: string[] = []
  for (const g of groups) {
    const history = recent.filter((r) => r.recipient === g.ownerEmail).map((r) => r.sentAt)
    const decision = shouldNudge(history, new Date(), g.total > 0)
    if (!decision.send) {
      skipped.push(`${g.ownerEmail}: ${decision.reason}`)
      continue
    }
    const items = g.byKind
      .map((k) => `<li><a href="${esc(base + k.href)}">${esc(k.label)}</a>: ${k.count}${k.oldestDays != null ? ` (oldest ${k.oldestDays} days)` : ""}</li>`)
      .join("")
    const res = await sendEmail({
      to: g.ownerEmail,
      subject: `${g.total} item${g.total === 1 ? "" : "s"} need your attention`,
      html: `<p>Hi ${esc(g.ownerName)},</p><p>These are open and owned by you:</p><ul>${items}</ul>${
        g.reassignedFrom.length
          ? `<p>Some items had no valid owner address (${esc(g.reassignedFrom.join(", "))}) and were sent to you as programme lead.</p>`
          : ""
      }`,
      kind: "automation-exceptions-digest",
    })
    if (res && (res as { ok?: boolean }).ok === false) continue
    await db.insert(automationNudges).values({ recipient: g.ownerEmail, nudgeKey: "exceptions-digest", channel: "email", detail: { count: g.total } })
    sent++
  }
  return { owners: groups.length, sent, skipped }
}

/** Daily Stage 9 step. Never runs in preview and never before the migration. */
export async function runAutomationDaily(): Promise<Record<string, unknown>> {
  const block = await automationJobBlock()
  if (block) return { skipped: block }
  const today = londonToday()
  const rules = await runRulesWatch(today)
  const nudges = isOutboundHold() ? { skipped: "Outbound hold is on" } : await runExceptionNudges(today)
  return { today, rules, nudges }
}
