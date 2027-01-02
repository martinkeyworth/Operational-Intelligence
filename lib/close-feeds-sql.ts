import { createHash } from "node:crypto"
import { sql, type SQL } from "drizzle-orm"
import type { CloseFeedValues } from "./close-feeds-shared"

/**
 * Drizzle expands a JS array parameter into `($1, $2)` (and `()` when empty), which
 * Postgres cannot cast to text[]. Arrays therefore travel as ONE jsonb parameter.
 */
export function textArrayParam(values: readonly string[]): SQL {
  return sql`array(select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))::text[]`
}

export function filledFields(values: CloseFeedValues): string[] {
  return [
    values.academyVleApprentices !== null ? "academyVleApprentices" : null,
    values.trainingLearners !== null ? "trainingLearners" : null,
  ].filter((f): f is string => f !== null)
}

/** Upserts the week's values (null never overwrites) and appends the delivery, in one statement. */
export function closeFeedRecordQuery(args: {
  weekEnding: string
  values: CloseFeedValues
  rawBody: string
  keptManual: readonly string[]
}): SQL {
  const sha = createHash("sha256").update(args.rawBody).digest("hex")
  const a = args.values.academyVleApprentices
  const t = args.values.trainingLearners
  return sql`
    with v as (
      insert into close_feed_values (week_ending, academy_vle_apprentices, academy_received_at,
        training_learners, training_received_at, updated_at)
      values (${args.weekEnding}::date, ${a}::int, case when ${a}::int is null then null else now() end,
        ${t}::int, case when ${t}::int is null then null else now() end, now())
      on conflict (week_ending) do update set
        academy_vle_apprentices = coalesce(excluded.academy_vle_apprentices, close_feed_values.academy_vle_apprentices),
        academy_received_at = coalesce(excluded.academy_received_at, close_feed_values.academy_received_at),
        training_learners = coalesce(excluded.training_learners, close_feed_values.training_learners),
        training_received_at = coalesce(excluded.training_received_at, close_feed_values.training_received_at),
        updated_at = now()
      returning week_ending
    )
    insert into close_feed_deliveries (week_ending, body_sha256, raw, filled, kept_manual)
    select week_ending, ${sha}, ${args.rawBody}::jsonb, ${textArrayParam(filledFields(args.values))},
      ${textArrayParam(args.keptManual)} from v`
}
