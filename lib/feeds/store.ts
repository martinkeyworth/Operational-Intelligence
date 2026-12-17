import "server-only"
import { sql } from "drizzle-orm"
import { afterFailure, canTransition, dedupeKey, replayBlock, sha256, type IntakeItem, type NormalisedItem, type QueueState } from "./intake-shared"
import type { FeedId } from "./registry-shared"
import { feedWriteBlock, rows } from "./schema"

export type IngestOutcome = { queueId: number; recordId: number | null; state: QueueState; duplicate: boolean; error?: string }

/**
 * Queue then process each item. The queue dedupe key makes replays, double-posts and
 * watcher retries return the original row; the record dedupe key means a KPI can
 * never count the same item twice even if processing runs again.
 */
export async function ingest(source: FeedId, identity: string, items: NormalisedItem[], bodyHash: string): Promise<{ ok: true; outcomes: IngestOutcome[] } | { ok: false; error: string }> {
  const block = await feedWriteBlock()
  if (block) return { ok: false, error: block }
  const outcomes: IngestOutcome[] = []
  for (const item of items) {
    const minimal = { kind: item.kind, metric: item.metric, externalId: item.externalId, version: item.version, dimension: item.dimension, value: item.value, asOf: item.asOf, contentHash: item.contentHash }
    const inserted = await rows(sql`
      insert into feed_queue (dedupe_key, source, state, item, body_hash, connector_identity)
      values (${item.dedupeKey}, ${source}, 'received', ${JSON.stringify(minimal)}::jsonb, ${bodyHash}, ${identity})
      on conflict (dedupe_key) do nothing
      returning id`)
    if (!inserted.length) {
      const [orig] = await rows(sql`select id, state, record_id from feed_queue where dedupe_key = ${item.dedupeKey}`)
      outcomes.push({ queueId: Number(orig.id), recordId: orig.record_id == null ? null : Number(orig.record_id), state: orig.state as QueueState, duplicate: true })
      continue
    }
    outcomes.push(await processQueueItem(Number(inserted[0].id)))
  }
  return { ok: true, outcomes }
}

/** Snapshots polled by an in-app adapter go through exactly the same path as watcher intake. */
export async function ingestAdapterItems(source: FeedId, items: IntakeItem[], nowMs: number) {
  const normalised = items.map((i) => ({ ...i, ...dedupeKey(source, i) }))
  return ingest(source, `adapter:${source}`, normalised, sha256(`adapter:${source}:${nowMs}`))
}

export async function processQueueItem(queueId: number): Promise<IngestOutcome> {
  const claimed = await rows(sql`
    update feed_queue set state = 'processing', attempts = attempts + 1
    where id = ${queueId} and state in ('received','queued','failed')
    returning id, source, item, body_hash, connector_identity, dedupe_key, attempts, received_at`)
  if (!claimed.length) {
    const [cur] = await rows(sql`select state, record_id from feed_queue where id = ${queueId}`)
    return { queueId, recordId: cur?.record_id == null ? null : Number(cur.record_id), state: (cur?.state as QueueState) ?? "failed", duplicate: false }
  }
  const q = claimed[0]
  const item = q.item as IntakeItem & { contentHash: string }
  try {
    const rec = await rows(sql`
      insert into feed_records (dedupe_key, source, kind, metric, dimension, external_id, version, content_hash, value, as_of, fetched_at, connector_identity, payload_ref, queue_id)
      values (${q.dedupe_key}, ${q.source}, ${item.kind}, ${item.metric}, ${item.dimension}, ${item.externalId}, ${item.version}, ${item.contentHash},
              ${item.value}, ${item.asOf}::timestamptz, ${q.received_at as string}::timestamptz, ${q.connector_identity}, ${`sha256:${q.body_hash}`}, ${queueId})
      on conflict (dedupe_key) do update set dedupe_key = excluded.dedupe_key
      returning id`)
    const recordId = Number(rec[0].id)
    await rows(sql`update feed_queue set state = 'processed', processed_at = now(), record_id = ${recordId}, last_error = null, next_attempt_at = null where id = ${queueId}`)
    return { queueId, recordId, state: "processed", duplicate: false }
  } catch (e) {
    const next = afterFailure(Number(q.attempts), Date.now())
    const msg = (e instanceof Error ? e.message : "processing failed").slice(0, 300)
    await rows(sql`update feed_queue set state = ${next.state}, next_attempt_at = ${next.nextAttemptAt}::timestamptz, last_error = ${msg} where id = ${queueId}`)
    return { queueId, recordId: null, state: next.state, duplicate: false, error: msg }
  }
}

/** Cron: retry failed items whose backoff has elapsed. */
export async function retryDue(limit = 100): Promise<number> {
  const due = await rows(sql`select id from feed_queue where state = 'failed' and next_attempt_at <= now() order by next_attempt_at limit ${limit}`)
  for (const d of due) await processQueueItem(Number(d.id))
  return due.length
}

/** Ops replay of one failed/dead-lettered item. Safe: processing is idempotent on the record key. */
export async function replay(queueId: number, actor: { id: string; name: string }): Promise<{ ok: boolean; error?: string }> {
  const block = await feedWriteBlock()
  if (block) return { ok: false, error: block }
  const [cur] = await rows(sql`select state from feed_queue where id = ${queueId}`)
  if (!cur) return { ok: false, error: "Not found." }
  const why = replayBlock(cur.state as QueueState)
  if (why) return { ok: false, error: why }
  if (!canTransition(cur.state as QueueState, "queued")) return { ok: false, error: "Cannot replay from this state." }
  await rows(sql`update feed_queue set state = 'queued', attempts = 0, next_attempt_at = null where id = ${queueId} and state in ('failed','dead-letter')`)
  await rows(sql`insert into feed_audit_log (actor_user_id, actor_name, action, detail) values (${actor.id}, ${actor.name}, 'replay', ${JSON.stringify({ queueId })}::jsonb)`)
  const res = await processQueueItem(queueId)
  return res.state === "processed" ? { ok: true } : { ok: false, error: res.error ?? `Now ${res.state}.` }
}

export async function recordRun(source: FeedId, ok: boolean, items: number, error: string | null) {
  await rows(sql`insert into feed_runs (source, finished_at, ok, items, error) values (${source}, now(), ${ok}, ${items}, ${error})`)
}
