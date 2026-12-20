import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { RETENTION_POLICIES, buildRetentionReport, retentionCutoff, type RetentionCount } from "@/lib/retention-shared"

/** Read-only counts of what each retention policy WOULD remove. Nothing is deleted. */
export async function getRetentionReport(now = new Date()) {
  const counts: RetentionCount[] = []
  for (const p of RETENTION_POLICIES) {
    const cutoff = retentionCutoff(p, now).toISOString()
    // Table/column names come from the constant policy list above, never from input.
    const table = sql.raw(`"${p.table}"`)
    const col = sql.raw(`"${p.column}"`)
    try {
      const res = await db.execute(sql`
        select count(*)::int as total,
               count(*) filter (where ${col} < ${cutoff})::int as would,
               min(${col}) as oldest
          from ${table}`)
      const row = ((res as { rows?: Record<string, unknown>[] }).rows?.[0] ??
        (res as unknown as Record<string, unknown>[])[0]) as Record<string, unknown>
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
  return buildRetentionReport(counts, now)
}
