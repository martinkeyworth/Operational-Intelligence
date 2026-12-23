import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { rows } from "@/lib/feeds/schema"
import { previewWriteBlock } from "@/lib/payslip-schema"
import { raidSchemaReady } from "@/lib/raid/schema"
import { insertItem, loadRaid, persistDelta } from "@/lib/raid/store"
import type { RaidItem } from "@/lib/raid/raid-shared"
import {
  AGEING_ACTOR,
  closeForCompletedAction,
  escalateForAge,
  planAgeing,
  reopenForAction,
  summarisePlan,
  type ActionRaidLink,
  type AgeingOp,
  type AgedItem,
} from "./ageing-shared"
import type { Person, RoutedItem, RoutingDirectory } from "./routing-shared"

export const STAGE13_MIGRATION_PENDING =
  "My actions ageing isn't switched on yet: scripts/stage-13-my-actions-raid.sql hasn't been applied. Nothing was saved."

const tableExists = async (name: string) => {
  const [r] = await rows(sql`select to_regclass(${`public.${name}`}) is not null as ok`)
  return !!r?.ok
}

export const stage13SchemaReady = cache(async (): Promise<boolean> => {
  try {
    const [links, res] = await Promise.all([tableExists("action_raid_links"), tableExists("payslip_receipt_resolutions")])
    if (!links || !res) return false
    const [c] = await rows(sql`select count(*)::int as n from information_schema.columns
      where table_schema = 'public' and table_name = 'sites' and column_name = 'manager_user_ids'`)
    return Number(c?.n) === 1
  } catch (e) {
    console.error("[ageing] schema readiness check failed", e)
    return false
  }
})

/** Preview (shared live DB) or migration pending -> no writes. */
export async function ageingWriteBlock(): Promise<string | null> {
  const preview = previewWriteBlock()
  if (preview) return preview
  if (!(await stage13SchemaReady())) return STAGE13_MIGRATION_PENDING
  if (!(await raidSchemaReady())) return "RAID tables are missing. Nothing was saved."
  return null
}

export async function loadActionRaidLinks(): Promise<ActionRaidLink[]> {
  if (!(await stage13SchemaReady())) return []
  const r = await rows(sql`select action_key, raid_item_id, escalation_level, closed_by_action_at from action_raid_links`)
  return r.map((x) => ({
    actionKey: String(x.action_key),
    raidItemId: Number(x.raid_item_id),
    escalationLevel: Number(x.escalation_level) as 0 | 1 | 2,
    closedByActionAt: x.closed_by_action_at ? new Date(x.closed_by_action_at as string).toISOString() : null,
  }))
}

/** sites.manager_user_ids, once the column exists. */
export async function loadStructuredSiteManagers(): Promise<Record<number, string[]>> {
  if (!(await stage13SchemaReady())) return {}
  const r = await rows(sql`select id, manager_user_ids from sites where manager_user_ids is not null`)
  return Object.fromEntries(r.map((x) => [Number(x.id), (x.manager_user_ids as string[]) ?? []]))
}

export type PayslipResolution = {
  payslipId: number
  side: "individual" | "manager"
  resolution: "confirmed-outside-app" | "waived-by-hr-policy"
  reason: string
  recordedByName: string
  recordedAt: string
}

export async function loadPayslipResolutions(): Promise<PayslipResolution[]> {
  if (!(await stage13SchemaReady())) return []
  const r = await rows(sql`select payslip_id, side, resolution, reason, recorded_by_name, recorded_at
    from payslip_receipt_resolutions where superseded_at is null`)
  return r.map((x) => ({
    payslipId: Number(x.payslip_id),
    side: x.side as PayslipResolution["side"],
    resolution: x.resolution as PayslipResolution["resolution"],
    reason: String(x.reason),
    recordedByName: String(x.recorded_by_name),
    recordedAt: new Date(x.recorded_at as string).toISOString(),
  }))
}

export async function insertPayslipResolution(r: {
  payslipId: number
  side: "individual" | "manager"
  resolution: PayslipResolution["resolution"]
  reason: string
  actor: { id: string; name: string }
}): Promise<void> {
  await rows(sql`update payslip_receipt_resolutions set superseded_at = now()
    where payslip_id = ${r.payslipId} and side = ${r.side} and superseded_at is null`)
  await rows(sql`insert into payslip_receipt_resolutions (payslip_id, side, resolution, reason, recorded_by_user_id, recorded_by_name)
    values (${r.payslipId}, ${r.side}, ${r.resolution}, ${r.reason.trim()}, ${r.actor.id}, ${r.actor.name})`)
}

export type AgeingRun = {
  mode: "dry-run" | "applied"
  blocked: string | null
  todayIso: string
  summary: ReturnType<typeof summarisePlan>
  ops: AgeingOp[]
  aged: AgedItem[]
  warnings: string[]
}

/**
 * Daily job. apply=false (default) is a read-only dry run. apply=true executes
 * the plan, but refuses in preview and before the migration. Every write is
 * keyed on action_key, so a replay or double run changes nothing.
 */
export async function runAgeing(input: {
  items: RoutedItem[]
  people: Person[]
  dir: RoutingDirectory
  todayIso: string
  apply?: boolean
  nowMs?: number
}): Promise<AgeingRun> {
  const nowMs = input.nowMs ?? Date.now()
  const [links, raidLoad] = await Promise.all([loadActionRaidLinks(), loadRaid(nowMs)])
  const raid: RaidItem[] = raidLoad.mode === "live" ? raidLoad.items : []
  const { ops, aged } = planAgeing({ items: input.items, links, raid, ctx: { people: input.people, dir: input.dir, todayIso: input.todayIso } })
  const base = { todayIso: input.todayIso, summary: summarisePlan(ops), ops, aged }
  const warnings = ops
    .filter((o) => o.op === "warn-manual-close")
    .map((o) => `RAID #${(o as { raidItemId: number }).raidItemId} was closed manually but action ${o.actionKey} is still outstanding: the action stays open`)
  if (!input.apply) return { ...base, mode: "dry-run", blocked: null, warnings }
  const blocked = await ageingWriteBlock()
  if (blocked) return { ...base, mode: "dry-run", blocked, warnings }

  const raidBy = new Map(raid.map((r) => [r.id, r]))
  const ageBy = new Map(aged.map((a) => [a.item.key, a.age]))
  const createdBy = new Map<string, number>()
  for (const o of ops) {
    const age = ageBy.get(o.actionKey)
    if (o.op === "create") {
      const id = await insertItem(o.draft, AGEING_ACTOR)
      createdBy.set(o.actionKey, id)
      await rows(sql`insert into action_raid_links (action_key, raid_item_id, escalation_level, age_basis, age_from)
        values (${o.actionKey}, ${id}, ${o.stage}, ${age!.basis}, ${age!.from}::date) on conflict (action_key) do nothing`)
    } else if (o.op === "link-existing") {
      await rows(sql`insert into action_raid_links (action_key, raid_item_id, escalation_level, age_basis, age_from)
        values (${o.actionKey}, ${o.raidItemId}, ${o.stage}, ${age!.basis}, ${age!.from}::date) on conflict (action_key) do nothing`)
    } else if (o.op === "link-planned") {
      const id = createdBy.get(o.primaryActionKey)
      if (id === undefined) continue
      await rows(sql`insert into action_raid_links (action_key, raid_item_id, escalation_level, age_basis, age_from)
        values (${o.actionKey}, ${id}, ${o.stage}, ${age!.basis}, ${age!.from}::date) on conflict (action_key) do nothing`)
    } else if (o.op === "escalate") {
      const r = raidBy.get(o.raidItemId)!
      await persistDelta(r, escalateForAge(r, o.to, age!.days, nowMs))
      await rows(sql`update action_raid_links set escalation_level = ${o.to}, escalated_at = now() where action_key = ${o.actionKey}`)
    } else if (o.op === "close") {
      const r = raidBy.get(o.raidItemId)!
      await persistDelta(r, closeForCompletedAction(r, o.actionKey, nowMs))
      await rows(sql`update action_raid_links set closed_by_action_at = now() where action_key = ${o.actionKey}`)
    } else if (o.op === "settle") {
      await rows(sql`update action_raid_links set closed_by_action_at = now() where action_key = ${o.actionKey}`)
    } else if (o.op === "reopen") {
      const r = raidBy.get(o.raidItemId)!
      await persistDelta(r, reopenForAction(r, o.actionKey, nowMs))
      await rows(sql`update action_raid_links set closed_by_action_at = null, reopened_at = now(), escalation_level = ${o.stage}
        where action_key = ${o.actionKey}`)
    }
  }
  return { ...base, mode: "applied", blocked: null, warnings }
}
