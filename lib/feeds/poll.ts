import "server-only"
import { sql } from "drizzle-orm"
import { ADAPTERS, type Fetcher } from "./adapters-shared"
import { connection, feedById } from "./registry-shared"
import { feedJobBlock, hasEnv, rows } from "./schema"
import { ingestAdapterItems, recordRun, retryDue } from "./store"
import { loadFeedsOverview } from "./loader"

const fetcher: Fetcher = async (url, init) => {
  const res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(20_000) })
  return { ok: res.ok, status: res.status, json: () => res.json() }
}

/**
 * Cron step "feeds-poll": run each in-app adapter that has credentials, retry due
 * queue items, then sync open feed exceptions. Never runs in preview. Sends no email:
 * exceptions are routed to the owner's /feeds screen.
 */
export async function runFeedsPoll(nowMs = Date.now()) {
  const block = await feedJobBlock()
  if (block) return { skipped: block }

  const polled: { source: string; status: string; items?: number; error?: string }[] = []
  for (const adapter of ADAPTERS) {
    const feed = feedById(adapter.id)
    if (!feed || connection(feed, hasEnv).via !== "adapter") {
      polled.push({ source: adapter.id, status: "not-connected" })
      continue
    }
    const res = await adapter.run((n) => process.env[n], fetcher, nowMs)
    if (res.status === "ok") {
      const ing = await ingestAdapterItems(adapter.id, res.items, nowMs)
      await recordRun(adapter.id, ing.ok, res.items.length, ing.ok ? null : ing.error)
      polled.push({ source: adapter.id, status: ing.ok ? "ok" : "error", items: res.items.length, error: ing.ok ? undefined : ing.error })
    } else if (res.status === "error") {
      await recordRun(adapter.id, false, 0, res.error)
      polled.push({ source: adapter.id, status: "error", error: res.error })
    } else {
      polled.push({ source: adapter.id, status: "not-connected" })
    }
  }

  const retried = await retryDue()
  const exceptions = await syncExceptions(nowMs)
  return { polled, retried, exceptions }
}

/** One open row per feed+kind; refreshes last_seen, resolves anything no longer raised. */
export async function syncExceptions(nowMs: number) {
  const overview = await loadFeedsOverview(nowMs)
  const raised = overview.exceptions
  for (const e of raised) {
    const routeTo = sql`${sql.raw(`array[${e.routeTo.map((x) => `'${x.replace(/'/g, "")}'`).join(",")}]::text[]`)}`
    await rows(sql`
      insert into feed_exceptions (source, kind, severity, route_to, detail) values (${e.feedId}, ${e.kind}, ${e.severity}, ${routeTo}, ${e.detail})
      on conflict (source, kind) where resolved_at is null do update set last_seen_at = now(), detail = excluded.detail, severity = excluded.severity`)
  }
  const keep = new Set(raised.map((e) => `${e.feedId}|${e.kind}`))
  const open = await rows(sql`select id, source, kind from feed_exceptions where resolved_at is null`)
  let resolved = 0
  for (const o of open) {
    if (keep.has(`${o.source}|${o.kind}`)) continue
    await rows(sql`update feed_exceptions set resolved_at = now() where id = ${Number(o.id)}`)
    resolved++
  }
  return { open: raised.length, resolved }
}
