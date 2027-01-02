import "server-only"
import { cache } from "react"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { getManualKpiResults } from "@/lib/data"
import { NO_CLOSE_FEEDS, type CloseFeedStore, type CloseFeedValues } from "./close-feeds-shared"
import { closeFeedRecordQuery } from "./close-feeds-sql"

type Rows = Record<string, unknown>[]
const rowsOf = (res: unknown): Rows => (res as { rows?: Rows }).rows ?? (res as Rows)
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v))

export const CLOSE_FEEDS_MIGRATION = "scripts/close-feed-intake.sql"

export const closeFeedsSchemaReady = cache(async (): Promise<boolean> => {
  try {
    const r = rowsOf(
      await db.execute(sql`select
        to_regclass('public.close_feed_values') is not null as a,
        to_regclass('public.close_feed_deliveries') is not null as b`),
    )[0]
    return r?.a === true && r?.b === true
  } catch (e) {
    console.error("[close-feeds] schema check failed", e)
    return false
  }
})

/** Writes only in production (previews share the live database) and only after the migration. */
export async function closeFeedsWriteBlock(): Promise<string | null> {
  if (process.env.VERCEL_ENV !== "production") return "Close feed writes are locked outside production."
  if (!(await closeFeedsSchemaReady())) return `Close feed intake needs ${CLOSE_FEEDS_MIGRATION} applied.`
  return null
}

/** Source values received for a week (null = not received). Read-only. */
export async function loadCloseFeeds(weekEnding: string): Promise<CloseFeedValues> {
  if (!(await closeFeedsSchemaReady())) return NO_CLOSE_FEEDS
  try {
    const r = rowsOf(
      await db.execute(sql`select academy_vle_apprentices, training_learners
        from close_feed_values where week_ending = ${weekEnding}::date`),
    )[0]
    if (!r) return NO_CLOSE_FEEDS
    return {
      academyVleApprentices: numOrNull(r.academy_vle_apprentices),
      trainingLearners: numOrNull(r.training_learners),
    }
  } catch (e) {
    console.error("[close-feeds] read failed", e)
    return NO_CLOSE_FEEDS
  }
}

export const pgCloseFeedStore: CloseFeedStore = {
  writeBlock: closeFeedsWriteBlock,
  async manualPresent(weekEnding) {
    const [academy, training] = await Promise.all([
      db.execute(sql`select exists(
          select 1 from training_weeks tw join sites s on s.id = tw.site_id
          where tw.week_ending = ${weekEnding}::date and tw.confirmed and s.site_type = 'training'
        ) as present`),
      getManualKpiResults("Training", weekEnding),
    ])
    return {
      academyVleApprentices: rowsOf(academy)[0]?.present === true,
      trainingLearners: training.length > 0 && training.every((r) => r.entered),
    }
  },
  async record({ weekEnding, values, rawBody, keptManual }) {
    await db.execute(closeFeedRecordQuery({ weekEnding, values, rawBody, keptManual }))
  },
}
