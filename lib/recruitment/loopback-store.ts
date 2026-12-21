import "server-only"
import { createHash } from "node:crypto"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { routeOutreach } from "./pipeline-shared"
import type { CrawlBatchResult, SeenIndex } from "./crawl-intake-shared"
import type { LivePipelineRow } from "./loopback-live-shared"
import { londonDateOf } from "./loopback-shared"

type Rows = Record<string, unknown>[]
const rowsOf = (res: unknown): Rows => (res as { rows?: Rows }).rows ?? (res as Rows)
const iso = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)) : null)
/** created_at is `timestamp without time zone` written in UTC; a bare string has no zone, so mark it UTC. */
const utcIso = (v: unknown): string => {
  if (v instanceof Date) return v.toISOString()
  const s = String(v ?? "").replace(" ", "T")
  return /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`
}

export const crawlSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const r = rowsOf(
      await db.execute(sql`select
        to_regclass('public.recruitment_crawl_batches') is not null as a,
        exists (select 1 from information_schema.columns
          where table_name = 'recruitment_candidates' and column_name = 'source_ref') as b`),
    )[0]
    return r?.a === true && r?.b === true
  } catch (e) {
    console.error("[loopback] crawl schema check failed", e)
    return false
  }
})

/** Crawl intake writes only in production (preview shares the live database) and only after migration. */
export async function crawlWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV !== "production") return "Crawl intake writes are locked outside production."
  if (!(await crawlSchemaReady())) return "Crawl intake needs scripts/reporting-loopback.sql applied."
  return null
}

/** Live pipeline rows for the loop-back. Read-only. */
export async function loadLivePipelineRows(): Promise<LivePipelineRow[]> {
  const crawl = await crawlSchemaReady()
  const res = crawl
    ? await db.execute(sql`select c.id, c.name, c.candidate_type, c.pipeline_stage, c.created_at, c.stage_changed_at,
        c.crawl_kind, c.crawl_run_at, c.source_ref, c.personnel_barber_id, h.start_date
        from recruitment_candidates c left join recruitment_hire_details h on h.candidate_id = c.id order by c.id`)
    : await db.execute(sql`select c.id, c.name, c.candidate_type, c.pipeline_stage, c.created_at, c.stage_changed_at,
        null as crawl_kind, null as crawl_run_at, null as source_ref, c.personnel_barber_id, h.start_date
        from recruitment_candidates c left join recruitment_hire_details h on h.candidate_id = c.id order by c.id`)
  return rowsOf(res).map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    candidateType: r.candidate_type == null ? null : String(r.candidate_type),
    pipelineStage: String(r.pipeline_stage),
    createdAt: utcIso(r.created_at),
    stageChangedAt: iso(r.stage_changed_at),
    crawlKind: r.crawl_kind == null ? null : String(r.crawl_kind),
    crawlRunAt: iso(r.crawl_run_at),
    sourceRef: r.source_ref == null ? null : String(r.source_ref),
    personnelBarberId: r.personnel_barber_id == null ? null : Number(r.personnel_barber_id),
    startDate: r.start_date ? String(iso(r.start_date)).slice(0, 10) : null,
  }))
}

/** Everything already recorded, for dedupe: batch IDs, seen.json IDs, source URLs and handles. */
export async function loadSeenIndex(): Promise<SeenIndex> {
  const [batches, cands] = await Promise.all([
    db.execute(sql`select submission_id from recruitment_crawl_batches`),
    db.execute(sql`select source_ref, source_url, lower(handle) as handle from recruitment_candidates`),
  ])
  const c = rowsOf(cands)
  const set = (k: string) => new Set(c.map((r) => r[k]).filter((v): v is string => typeof v === "string" && v !== ""))
  return {
    submissionIds: new Set(rowsOf(batches).map((r) => String(r.submission_id))),
    seenIds: set("source_ref"),
    sourceUrls: set("source_url"),
    handles: set("handle"),
  }
}

/** Records the batch and inserts accepted rows at Connected. Nothing is sent. Unique indexes stop races. */
export async function recordCrawlBatch(
  r: Extract<CrawlBatchResult, { ok: true }>,
  rawBody: string,
): Promise<{ inserted: number; skipped: number }> {
  const bodyHash = createHash("sha256").update(rawBody).digest("hex")
  const crawledOn = londonDateOf(r.crawledAt)
  return db.transaction(async (tx) => {
    const claimed = rowsOf(
      await tx.execute(sql`insert into recruitment_crawl_batches
        (submission_id, crawl, crawled_at, week_commencing, accepted, duplicates, body_sha256)
        values (${r.submissionId}, ${r.crawl}, ${r.crawledAt}, ${r.week}, 0, ${r.duplicates.length}, ${bodyHash})
        on conflict (submission_id) do nothing returning submission_id`),
    )
    if (claimed.length === 0) return { inserted: 0, skipped: r.accepted.length }
    let inserted = 0
    for (const row of r.accepted) {
      const route = routeOutreach(row.candidateType)
      const res = rowsOf(
        await tx.execute(sql`insert into recruitment_candidates
          (name, role, source, stage, status, handle, shop, location, source_crawl_date, pipeline_stage,
           candidate_type, sender_mailbox, crawl_kind, crawl_run_at, source_ref, source_url, crawl_submission_id)
          values (${row.name}, 'Barber', 'Muse crawl', 'Contacted', 'Active', ${row.handle}, ${row.shop}, ${row.location},
           ${crawledOn}, 'Connected', ${row.candidateType}, ${route?.fromAddress ?? null}, ${r.crawl}, ${r.crawledAt},
           ${row.seenId}, ${row.sourceUrl}, ${r.submissionId})
          on conflict do nothing returning id`),
      )
      inserted += res.length
    }
    await tx.execute(sql`update recruitment_crawl_batches
      set accepted = ${inserted}, duplicates = ${r.duplicates.length + (r.accepted.length - inserted)}
      where submission_id = ${r.submissionId}`)
    return { inserted, skipped: r.accepted.length - inserted }
  })
}
