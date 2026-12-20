import "server-only"
import { sql } from "drizzle-orm"
import { db } from "@/lib/db"
import {
  cronJobName,
  isCronAuthorized,
  ledgerRecordingAllowed,
  runWithLedger,
  type CronLedgerStore,
} from "@/lib/cron-ledger-shared"

function firstRow(res: unknown): Record<string, unknown> | undefined {
  const r = res as { rows?: Record<string, unknown>[] }
  return r.rows?.[0] ?? (res as Record<string, unknown>[])[0]
}

/** Never creates the table; only checks whether the approved migration has created it. */
export async function cronLedgerTableReady(): Promise<boolean> {
  try {
    const row = firstRow(await db.execute(sql`select to_regclass('public.cron_runs') is not null as ok`))
    return row?.ok === true
  } catch {
    return false
  }
}

async function cronLedgerStore(): Promise<CronLedgerStore | null> {
  const vercelEnv = process.env.VERCEL_ENV
  if (vercelEnv !== "production") return null
  const tableReady = await cronLedgerTableReady()
  if (!ledgerRecordingAllowed({ vercelEnv, tableReady })) return null
  const deployment = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? null
  return {
    async start(job, route, startedAt) {
      const row = firstRow(
        await db.execute(sql`
          insert into cron_runs (job, route, started_at, status, deployment)
          values (${job}, ${route}, ${startedAt.toISOString()}, 'running', ${deployment})
          returning id`),
      )
      return row?.id == null ? null : Number(row.id)
    },
    async finish(id, r, finishedAt) {
      await db.execute(sql`
        update cron_runs
           set finished_at = ${finishedAt.toISOString()}, status = ${r.status},
               http_status = ${r.httpStatus}, duration_ms = ${r.durationMs}, error_summary = ${r.errorSummary}
         where id = ${id}`)
    },
  }
}

/** Wraps a cron handler. Schedules, auth and the handler's response are unchanged. */
export async function withCronLedger(
  req: Request,
  route: string,
  handler: (req: Request) => Promise<Response>,
): Promise<Response> {
  const url = new URL(req.url)
  let store: CronLedgerStore | null = null
  if (isCronAuthorized(req.headers.get("authorization"), url.searchParams.get("secret"), process.env.CRON_SECRET)) {
    try {
      store = await cronLedgerStore()
    } catch (e) {
      console.error("[cron-ledger] unavailable (job continues)", e)
    }
  }
  return runWithLedger(cronJobName(route, url.searchParams.get("step")), route, store, () => handler(req))
}

export type CronRunRow = {
  id: number
  job: string
  startedAt: string
  finishedAt: string | null
  status: string
  httpStatus: number | null
  durationMs: number | null
  errorSummary: string | null
}

export async function getRecentCronRuns(limit = 100): Promise<CronRunRow[] | null> {
  if (!(await cronLedgerTableReady())) return null
  const res = await db.execute(sql`
    select id, job, started_at, finished_at, status, http_status, duration_ms, error_summary
      from cron_runs order by started_at desc limit ${limit}`)
  const rows = ((res as { rows?: Record<string, unknown>[] }).rows ?? (res as unknown as Record<string, unknown>[])) as Record<string, unknown>[]
  return rows.map((r) => ({
    id: Number(r.id),
    job: String(r.job),
    startedAt: new Date(r.started_at as string).toISOString(),
    finishedAt: r.finished_at ? new Date(r.finished_at as string).toISOString() : null,
    status: String(r.status),
    httpStatus: r.http_status == null ? null : Number(r.http_status),
    durationMs: r.duration_ms == null ? null : Number(r.duration_ms),
    errorSummary: (r.error_summary as string | null) ?? null,
  }))
}
