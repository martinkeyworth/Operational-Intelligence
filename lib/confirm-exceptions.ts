import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { CONFIRM_PREVIEW_LOCK } from "@/lib/confirmation-store"
import type { ActiveOverride, OverrideAssertions, OverrideException, OverridePlan } from "@/lib/confirm-exceptions-shared"

type Rows = Record<string, unknown>[]
const rowsOf = (res: unknown): Rows => (res as { rows?: Rows }).rows ?? (res as Rows)

/** scripts/confirm-with-exceptions.sql creates these; until then every write refuses and every read is empty. */
export const overrideSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const r = rowsOf(
      await db.execute(sql`select
        to_regclass('public.site_confirmation_overrides') is not null as a,
        to_regclass('public.site_confirmation_override_clearances') is not null as b`),
    )[0]
    return r?.a === true && r?.b === true
  } catch (e) {
    console.error("[confirm-exceptions] schema readiness check failed", e)
    return false
  }
})

export const OVERRIDE_MIGRATION_PENDING =
  "Confirm with exceptions needs a database update (scripts/confirm-with-exceptions.sql) that hasn't been applied yet. Nothing was saved."

/** Why an override write must be refused now, or null. Previews share the live database. */
export async function overrideWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV === "preview") return CONFIRM_PREVIEW_LOCK
  if (!(await overrideSchemaReady())) return OVERRIDE_MIGRATION_PENDING
  return null
}

export const overrideKey = (siteId: number, weekEnding: string) => `${siteId}:${weekEnding}`

function toActive(r: Record<string, unknown>): ActiveOverride {
  return {
    id: Number(r.id),
    siteId: Number(r.site_id),
    weekEnding: String(r.week_ending),
    actorName: String(r.actor_name),
    actorEmail: String(r.actor_email),
    figuresTotalPence: Number(r.figures_total_pence),
    exceptions: (r.exceptions as OverrideException[]) ?? [],
    note: (r.note as string | null) ?? null,
    createdAt: new Date(r.created_at as string).toISOString(),
  }
}

/**
 * Overrides whose flag is still up: the LATEST override for a site-week that has
 * no clearance row. Read-only; empty until the migration is applied.
 */
export async function loadActiveOverrides(opts: { weekEnding?: string; siteId?: number } = {}): Promise<Map<string, ActiveOverride>> {
  const out = new Map<string, ActiveOverride>()
  if (!(await overrideSchemaReady())) return out
  const weekFilter = opts.weekEnding ? sql`and o.week_ending = ${opts.weekEnding}::date` : sql``
  const siteFilter = opts.siteId != null ? sql`and o.site_id = ${opts.siteId}` : sql``
  const rows = rowsOf(
    await db.execute(sql`
      select * from (
        select distinct on (o.site_id, o.week_ending)
          o.id, o.site_id, o.week_ending::text as week_ending, o.actor_name, o.actor_email,
          o.figures_total_pence::text as figures_total_pence, o.exceptions, o.note, o.created_at,
          c.id as clearance_id
        from site_confirmation_overrides o
        left join site_confirmation_override_clearances c on c.override_id = o.id
        where true ${weekFilter} ${siteFilter}
        order by o.site_id, o.week_ending, o.id desc
      ) latest
      where clearance_id is null`),
  )
  for (const r of rows) {
    const a = toActive(r)
    out.set(overrideKey(a.siteId, a.weekEnding), a)
  }
  return out
}

export async function loadActiveOverride(siteId: number, weekEnding: string): Promise<ActiveOverride | null> {
  return (await loadActiveOverrides({ siteId, weekEnding })).get(overrideKey(siteId, weekEnding)) ?? null
}

/** Structured manager user ids for a site (sites.manager_user_ids); empty when unset. */
export async function siteManagerUserIds(siteId: number): Promise<string[]> {
  try {
    const r = rowsOf(await db.execute(sql`select manager_user_ids from sites where id = ${siteId}`))[0]
    const ids = r?.manager_user_ids
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []
  } catch {
    return []
  }
}

export async function insertOverride(i: {
  siteId: number
  weekEnding: string
  actor: { id: string; name: string; email: string }
  plan: OverridePlan
}): Promise<ActiveOverride & { assertions: OverrideAssertions; attestationVersion: string }> {
  const rows = rowsOf(
    await db.execute(sql`
      insert into site_confirmation_overrides
        (site_id, week_ending, actor_user_id, actor_name, actor_email, figures_total_pence,
         exceptions, note, assertions, attestation_version, attestation_text)
      values
        (${i.siteId}, ${i.weekEnding}::date, ${i.actor.id}, ${i.actor.name}, ${i.actor.email.toLowerCase()},
         ${i.plan.figuresTotalPence}, ${JSON.stringify(i.plan.exceptions)}::jsonb, ${i.plan.note},
         ${JSON.stringify(i.plan.assertions)}::jsonb, ${i.plan.attestationVersion}, ${i.plan.attestationText})
      returning id, site_id, week_ending::text as week_ending, actor_name, actor_email,
        figures_total_pence::text as figures_total_pence, exceptions, note, created_at`),
  )
  return { ...toActive(rows[0]), assertions: i.plan.assertions, attestationVersion: i.plan.attestationVersion }
}

export async function insertClearance(i: {
  overrideId: number
  siteId: number
  weekEnding: string
  clearedBy: { id: string; name: string }
}): Promise<void> {
  await db.execute(sql`
    insert into site_confirmation_override_clearances (override_id, site_id, week_ending, cleared_by_user_id, cleared_by_name)
    values (${i.overrideId}, ${i.siteId}, ${i.weekEnding}::date, ${i.clearedBy.id}, ${i.clearedBy.name})
    on conflict (override_id) do nothing`)
}
