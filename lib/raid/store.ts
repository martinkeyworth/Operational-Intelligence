import "server-only"
import { sql } from "drizzle-orm"
import { rows, type Row } from "@/lib/feeds/schema"
import { syntheticRaid } from "./fixtures"
import { normaliseTitle, sourceKey, type RaidDraft, type RaidItem } from "./raid-shared"
import { raidMode } from "./schema"

export type RaidLoad = { mode: "live" | "synthetic"; items: RaidItem[]; source: string }

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v))
const day = (v: unknown) => (v == null ? null : (iso(v) as string).slice(0, 10))

export async function loadRaid(nowMs = Date.now()): Promise<RaidLoad> {
  if ((await raidMode()) === "synthetic") return { mode: "synthetic", items: syntheticRaid(nowMs), source: "Synthetic examples (preview)" }
  const [items, acts, decs, rets, evs] = await Promise.all([
    rows(sql`select * from raid_items order by id`),
    rows(sql`select * from raid_actions order by id`),
    rows(sql`select * from raid_decisions order by id`),
    rows(sql`select * from raid_retests order by id`),
    rows(sql`select * from raid_events where item_id is not null order by id`),
  ])
  const by = (list: Row[]) => {
    const m = new Map<number, Row[]>()
    for (const r of list) m.set(Number(r.item_id), [...(m.get(Number(r.item_id)) ?? []), r])
    return m
  }
  const [A, D, R, E] = [by(acts), by(decs), by(rets), by(evs)]
  return {
    mode: "live",
    source: "raid_items (derived)",
    items: items.map((r) => {
      const id = Number(r.id)
      return {
        id,
        ref: `${r.type}-${String(id).padStart(3, "0")}`,
        type: r.type,
        title: r.title,
        description: r.description,
        ownerName: r.owner_name,
        ownerEmail: r.owner_email,
        area: r.area,
        siteId: r.site_id == null ? null : Number(r.site_id),
        impact: r.impact,
        severity: r.severity,
        likelihood: r.likelihood ?? null,
        dueDate: day(r.due_date)!,
        reviewDate: day(r.review_date)!,
        nextRetestDate: day(r.next_retest_date),
        source: r.source,
        links: r.links ?? {},
        nextAction: r.next_action,
        decision: r.decision_need,
        state: r.state,
        closure: r.closure ?? null,
        mergedIntoId: r.merged_into_id == null ? null : Number(r.merged_into_id),
        createdAt: iso(r.created_at)!,
        actions: (A.get(id) ?? []).map((a) => ({ id: String(a.id), text: String(a.text), owner: String(a.owner), due: day(a.due)!, done: !!a.done })),
        decisions: (D.get(id) ?? []).map((x) => ({
          options: x.options as string[], decision: String(x.decision), decisionMaker: String(x.decision_maker),
          date: day(x.decided_on)!, rationale: String(x.rationale), resultingActions: x.resulting_actions as string[],
        })),
        retests: (R.get(id) ?? []).map((x) => ({ at: iso(x.created_at)!, actor: String(x.actor), result: x.result as "pass", evidence: String(x.evidence) })),
        history: (E.get(id) ?? []).map((x) => ({ at: iso(x.created_at)!, actor: String(x.actor), kind: x.kind as "edit", from: (x.from_state ?? undefined) as never, to: (x.to_state ?? undefined) as never, reason: String(x.reason) })),
      } as RaidItem
    }),
  }
}

/** Inserts a validated, deduped draft. The partial unique indexes are the last line of dedupe defence. */
export async function insertItem(d: RaidDraft, actor: string): Promise<number> {
  const [r] = await rows(sql`
    insert into raid_items (type, title, normalised_title, description, owner_name, owner_email, area, site_id, impact, severity, likelihood,
      due_date, review_date, next_retest_date, source, source_key, links, next_action, decision_need, created_by)
    values (${d.type}, ${d.title.trim()}, ${normaliseTitle(d.title)}, ${d.description}, ${d.ownerName}, ${d.ownerEmail.toLowerCase()}, ${d.area}, ${d.siteId},
      ${d.impact}, ${d.severity}, ${d.likelihood}, ${d.dueDate}::date, ${d.reviewDate}::date,
      ${d.type === "R" || d.type === "A" ? d.reviewDate : null}::date, ${JSON.stringify(d.source)}::jsonb, ${sourceKey(d.source)},
      ${JSON.stringify(d.links)}::jsonb, ${d.nextAction}, ${JSON.stringify(d.decision)}::jsonb, ${actor})
    returning id`)
  const id = Number(r.id)
  await rows(sql`insert into raid_actions (item_id, text, owner, due) values (${id}, ${d.nextAction}, ${d.ownerName}, ${d.dueDate}::date)`)
  await rows(sql`insert into raid_events (item_id, actor, kind, to_state, reason, detail) values (${id}, ${actor}, 'created', 'open', 'Raised', ${JSON.stringify({ source: d.source })}::jsonb)`)
  return id
}

/**
 * Persists what a pure rule changed: item state/closure/retest date/merge pointer, plus
 * any decisions, retests, actions and events appended after `before`. Never deletes.
 */
export async function persistDelta(before: RaidItem, after: RaidItem, originItemId: number | null = null): Promise<void> {
  await rows(sql`
    update raid_items set state = ${after.state}, closure = ${after.closure ? JSON.stringify(after.closure) : null}::jsonb,
      next_retest_date = ${after.nextRetestDate}::date, merged_into_id = ${after.mergedIntoId}, updated_at = now()
    where id = ${after.id}`)
  for (const x of after.decisions.slice(before.decisions.length))
    await rows(sql`insert into raid_decisions (item_id, options, decision, decision_maker, decided_on, rationale, resulting_actions, origin_item_id, recorded_by)
      values (${after.id}, ${JSON.stringify(x.options)}::jsonb, ${x.decision}, ${x.decisionMaker}, ${x.date}::date, ${x.rationale}, ${JSON.stringify(x.resultingActions)}::jsonb, ${originItemId}, ${x.decisionMaker})`)
  for (const x of after.retests.slice(before.retests.length))
    await rows(sql`insert into raid_retests (item_id, result, evidence, actor, origin_item_id) values (${after.id}, ${x.result}, ${x.evidence}, ${x.actor}, ${originItemId})`)
  for (const x of after.actions.slice(before.actions.length))
    await rows(sql`insert into raid_actions (item_id, text, owner, due, origin_item_id) values (${after.id}, ${x.text}, ${x.owner}, ${x.due}::date, ${originItemId})`)
  for (const x of after.history.slice(before.history.length))
    await rows(sql`insert into raid_events (item_id, actor, kind, from_state, to_state, reason) values (${after.id}, ${x.actor}, ${x.kind}, ${x.from ?? null}, ${x.to ?? null}, ${x.reason})`)
}
