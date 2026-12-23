import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  RETENTION_POLICIES,
  buildRetentionReport,
  nmwGuardViolations,
  purgeAllowed,
  purgeTargets,
  retentionCutoff,
  type RetentionCount,
} from "@/lib/retention-shared"

function firstRow(res: unknown): Record<string, unknown> | undefined {
  return ((res as { rows?: Record<string, unknown>[] }).rows?.[0] ??
    (res as unknown as Record<string, unknown>[])[0]) as Record<string, unknown> | undefined
}

async function countAll(now: Date): Promise<RetentionCount[]> {
  const counts: RetentionCount[] = []
  for (const p of RETENTION_POLICIES) {
    const cutoff = retentionCutoff(p, now).toISOString()
    // Table/column names come from the constant policy list, never from input.
    const table = sql.raw(`"${p.table}"`)
    const col = sql.raw(`"${p.column}"`)
    try {
      const row = firstRow(await db.execute(sql`
        select count(*)::int as total,
               count(*) filter (where ${col} < ${cutoff})::int as would,
               min(${col}) as oldest
          from ${table}`))
      counts.push({
        key: p.key,
        total: Number(row?.total ?? 0),
        wouldPurge: Number(row?.would ?? 0),
        oldest: row?.oldest ? new Date(row.oldest as string).toISOString() : null,
      })
    } catch (e) {
      console.error(`[retention] count failed for ${p.table}`, e)
    }
  }
  return counts
}

/** Read-only counts of what each retention policy WOULD remove. Nothing is deleted. */
export async function getRetentionReport(now = new Date()) {
  return buildRetentionReport(await countAll(now), now)
}

/**
 * The scheduled retention job. Dry run unless live purging is requested AND
 * approved (purgeAllowed). Each run is recorded in retention_runs when the
 * table exists. NMW evidence is never deleted: only purgeTargets() are touched.
 */
export async function runRetention(opts: { requestedLive?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date()
  const gate = purgeAllowed({
    requestedLive: !!opts.requestedLive,
    approval: process.env.RETENTION_PURGE_APPROVAL,
    vercelEnv: process.env.VERCEL_ENV,
  })
  const violations = nmwGuardViolations(RETENTION_POLICIES)
  const live = gate.live && violations.length === 0
  const counts = await countAll(now)
  const report = buildRetentionReport(counts, now, live)

  const purged: Record<string, number> = {}
  if (live) {
    for (const p of purgeTargets(RETENTION_POLICIES)) {
      const cutoff = retentionCutoff(p, now).toISOString()
      const table = sql.raw(`"${p.table}"`)
      const col = sql.raw(`"${p.column}"`)
      const row = firstRow(await db.execute(sql`
        with gone as (delete from ${table} where ${col} < ${cutoff} returning 1)
        select count(*)::int as n from gone`))
      purged[p.key] = Number(row?.n ?? 0)
    }
  }

  let runId: number | null = null
  try {
    const row = firstRow(await db.execute(sql`
      insert into retention_runs (mode, approval, report, purged, deployment)
      values (${live ? "live" : "dry-run"}, ${live ? process.env.RETENTION_PURGE_APPROVAL ?? null : null},
              ${JSON.stringify(report)}::jsonb, ${JSON.stringify(purged)}::jsonb,
              ${process.env.VERCEL_DEPLOYMENT_ID ?? null})
      returning id`))
    runId = row?.id != null ? Number(row.id) : null
  } catch (e) {
    console.error("[retention] could not record run (retention_runs missing?)", e)
  }

  return { runId, gate: gate.reason, nmwGuard: report.nmwGuard, mode: report.mode, purged, items: report.items }
}
