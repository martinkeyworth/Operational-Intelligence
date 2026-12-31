import "server-only"
import { createHash } from "node:crypto"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { addDaysIso, lastWeekEndingOn, londonToday } from "@/lib/dates-shared"
import type { SocialDayRow, SocialPost, SocialRowKind } from "./feed-shared"
import type { SocialIntakeStore } from "./intake-shared"
import { buildSocialWeek, type SocialDay, type SocialWeek } from "./brands-shared"
import { CADENCE_SEED, CONTENT_TYPES, evaluateCadence, seededCadenceRows, type CadenceLine, type CadenceRow, type ContentType } from "./cadence-shared"
import type { SocialBrandKey } from "./brands-shared"

type Rows = Record<string, unknown>[]
const rowsOf = (res: unknown): Rows => (res as { rows?: Rows }).rows ?? (res as Rows)
const dateStr = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v))

export const SOCIAL_MIGRATION = "scripts/social-feed-intake.sql"

export const socialSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const r = rowsOf(
      await db.execute(sql`select
        to_regclass('public.social_feed_snapshots') is not null as a,
        to_regclass('public.social_feed_rows') is not null as b,
        to_regclass('public.social_cadence_targets') is not null as c`),
    )[0]
    return r?.a === true && r?.b === true && r?.c === true
  } catch (e) {
    console.error("[social] schema check failed", e)
    return false
  }
})

/** Writes only in production (previews share the live database) and only after the migration. */
export async function socialWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV !== "production") return "Social feed writes are locked outside production."
  if (!(await socialSchemaReady())) return `Social feed intake needs ${SOCIAL_MIGRATION} applied.`
  return null
}

/** Database store: snapshot + rows in one statement; a date already held inserts nothing. */
export const pgSocialStore: SocialIntakeStore = {
  writeBlock: socialWriteBlock,
  async record({ date, rows, snapshot, rawBody }) {
    const sha = createHash("sha256").update(rawBody).digest("hex")
    const payload = JSON.stringify(
      rows.map((r) => ({
        kind: r.kind,
        ref: r.ref,
        label: r.label,
        url: r.url,
        followers: r.followers,
        following: r.following,
        post_count_total: r.postCountTotal,
        new_post_count: r.newPostCount,
        followers_delta: r.followersDelta,
        posts: r.posts,
        extra: r.extra,
      })),
    )
    const res = rowsOf(
      await db.execute(sql`
        with s as (
          insert into social_feed_snapshots (snapshot_date, body_sha256, raw, row_count)
          values (${date}::date, ${sha}, ${JSON.stringify(snapshot)}::jsonb, ${rows.length})
          on conflict (snapshot_date) do nothing
          returning id, snapshot_date
        ), r as (
          insert into social_feed_rows (snapshot_id, snapshot_date, kind, ref, label, url, followers, following,
            post_count_total, new_post_count, followers_delta, posts, extra)
          select s.id, s.snapshot_date, x.kind, x.ref, x.label, x.url, x.followers, x.following,
            x.post_count_total, x.new_post_count, x.followers_delta, coalesce(x.posts, '[]'::jsonb), coalesce(x.extra, '{}'::jsonb)
          from s cross join jsonb_to_recordset(${payload}::jsonb) as x(kind text, ref text, label text, url text,
            followers integer, following integer, post_count_total integer, new_post_count integer,
            followers_delta integer, posts jsonb, extra jsonb)
          returning 1
        )
        select (select id from s) as id, (select count(*) from r)::int as n`),
    )[0]
    const id = res?.id == null ? null : Number(res.id)
    return { duplicate: id === null, snapshotId: id }
  },
}

/** Daily rows for snapshots dated from..to (inclusive). Read-only. */
export async function loadSocialDays(from: string, to: string): Promise<SocialDay[]> {
  if (!(await socialSchemaReady())) return []
  const res = rowsOf(
    await db.execute(sql`select snapshot_date, kind, ref, label, url, followers, following, post_count_total,
        new_post_count, followers_delta, posts, extra
      from social_feed_rows where snapshot_date between ${from}::date and ${to}::date
      order by snapshot_date, kind, ref`),
  )
  const byDate = new Map<string, SocialDayRow[]>()
  for (const r of res) {
    const d = dateStr(r.snapshot_date)
    const row: SocialDayRow = {
      kind: String(r.kind) as SocialRowKind,
      ref: String(r.ref),
      label: String(r.label),
      url: (r.url as string | null) ?? null,
      followers: numOrNull(r.followers),
      following: numOrNull(r.following),
      postCountTotal: numOrNull(r.post_count_total),
      newPostCount: numOrNull(r.new_post_count),
      followersDelta: numOrNull(r.followers_delta),
      posts: (r.posts as SocialPost[] | null) ?? [],
      extra: (r.extra as Record<string, unknown> | null) ?? {},
    }
    byDate.set(d, [...(byDate.get(d) ?? []), row])
  }
  return [...byDate.entries()].map(([date, rows]) => ({ date, rows }))
}

export async function loadSnapshotDates(): Promise<string[]> {
  if (!(await socialSchemaReady())) return []
  const res = rowsOf(await db.execute(sql`select snapshot_date from social_feed_snapshots order by snapshot_date`))
  return res.map((r) => dateStr(r.snapshot_date))
}

/**
 * Brand view for one Sun-Sat week. Reads snapshots from 8 days before the week
 * (for the follower start point) to the day after it closes.
 */
export async function loadSocialWeek(weekEnding: string): Promise<SocialWeek> {
  const days = await loadSocialDays(addDaysIso(weekEnding, -14), addDaysIso(weekEnding, 1))
  const all = await loadSnapshotDates()
  const week = buildSocialWeek(days, weekEnding)
  // `covered` needs the first snapshot ever, not just the window's.
  const first = all[0] ?? null
  week.covered = !!first && first <= week.weekStart && week.latestSnapshot !== null && week.latestSnapshot >= addDaysIso(weekEnding, 1)
  return week
}

/** In-app weekly post targets already held in the `kpis` table (single source for the seed). */
export async function loadKpiPostTargets(): Promise<Record<string, number>> {
  const codes = [...new Set(CADENCE_SEED.map((s) => s.kpiCode).filter((c): c is string => !!c))]
  try {
    const res = rowsOf(await db.execute(sql`select code, green_threshold from kpis where code = any(${codes}::text[])`))
    const out: Record<string, number> = {}
    for (const r of res) if (r.green_threshold != null) out[String(r.code)] = Math.round(Number(r.green_threshold))
    return out
  } catch (e) {
    console.error("[social] kpi targets read failed", e)
    return {}
  }
}

export type CadenceSource = "table" | "kpis-seed"

/**
 * Cadence rows: the social_cadence_targets table once migrated (seeded from the
 * kpis table, then edited in the app). Before that, the same seed read live from
 * the kpis table, so the targets shown are always the app's own numbers.
 */
export async function loadCadenceRows(): Promise<{ rows: CadenceRow[]; source: CadenceSource }> {
  if (await socialSchemaReady()) {
    const res = rowsOf(
      await db.execute(sql`select id, brand, content_type, platform, weekly_minimum, seeded_from, updated_by, updated_at
        from social_cadence_targets`),
    )
    const byKey = new Map(res.map((r) => [`${r.brand}:${r.content_type}`, r]))
    const rows = CADENCE_SEED.map((s) => {
      const r = byKey.get(`${s.brand}:${s.contentType}`)
      return {
        id: r ? Number(r.id) : null,
        brand: s.brand,
        contentType: s.contentType,
        platform: CONTENT_TYPES.find((c) => c.key === s.contentType)!.platform,
        weeklyMinimum: r ? numOrNull(r.weekly_minimum) : null,
        seededFrom: r ? ((r.seeded_from as string | null) ?? null) : s.kpiCode,
        updatedBy: r ? ((r.updated_by as string | null) ?? null) : null,
        updatedAt: r?.updated_at ? new Date(String(r.updated_at)).toISOString() : null,
      } satisfies CadenceRow
    })
    return { rows, source: "table" }
  }
  const targets = await loadKpiPostTargets()
  return { rows: seededCadenceRows((code) => targets[code] ?? null), source: "kpis-seed" }
}

export async function updateCadenceMinimum(a: {
  brand: SocialBrandKey
  contentType: ContentType
  value: number | null
  actorName: string
}): Promise<{ before: number | null; changed: boolean }> {
  const res = rowsOf(
    await db.execute(sql`with old as (
        select id, weekly_minimum from social_cadence_targets where brand = ${a.brand} and content_type = ${a.contentType}
      ), upd as (
        update social_cadence_targets t set weekly_minimum = ${a.value}, updated_at = now(), updated_by = ${a.actorName}
        from old where t.id = old.id and t.weekly_minimum is distinct from ${a.value}::int
        returning t.id
      )
      select (select weekly_minimum from old) as before, (select count(*) from upd)::int as n, (select count(*) from old)::int as found`),
  )[0]
  if (!res || Number(res.found) === 0) throw new Error("That cadence row does not exist.")
  return { before: numOrNull(res.before), changed: Number(res.n) > 0 }
}

/** The most recent week that has closed (the Saturday before today). */
export function lastClosedWeekEnding(today = londonToday()): string {
  return lastWeekEndingOn(addDaysIso(today, -1))
}

export type SocialClose = { week: SocialWeek; lines: CadenceLine[]; source: CadenceSource }

export async function loadSocialClose(weekEnding: string): Promise<SocialClose> {
  const [week, cadence] = await Promise.all([loadSocialWeek(weekEnding), loadCadenceRows()])
  return { week, lines: evaluateCadence(cadence.rows, week), source: cadence.source }
}
