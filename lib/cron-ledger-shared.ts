/**
 * Pure cron run ledger logic. Recording is strictly fail-safe: a ledger failure
 * is logged and swallowed, never changes the job's response, never retries the
 * job, and never sends anything.
 */

export type CronRunStatus = "running" | "ok" | "skipped" | "error"

export type CronRunFinish = {
  status: CronRunStatus
  httpStatus: number | null
  durationMs: number
  errorSummary: string | null
}

export interface CronLedgerStore {
  start(job: string, route: string, startedAt: Date): Promise<number | null>
  finish(id: number, result: CronRunFinish, finishedAt: Date): Promise<void>
}

/** Only production writes to the ledger, and only once its table exists. Preview shares the prod DB. */
export function ledgerRecordingAllowed(opts: { vercelEnv: string | undefined; tableReady: boolean }): boolean {
  return opts.vercelEnv === "production" && opts.tableReady
}

/** Same rule the cron routes use: Bearer CRON_SECRET or ?secret=. Unauthorised calls are never recorded. */
export function isCronAuthorized(authHeader: string | null, secretParam: string | null, secret: string | undefined): boolean {
  if (!secret) return false
  return authHeader === `Bearer ${secret}` || secretParam === secret
}

export function cronJobName(route: string, step: string | null): string {
  return step ? `${route}?step=${step}` : route
}

/** Short, secret-free error text: no emails, tokens, keys or long hex strings. */
export function summariseError(raw: unknown, max = 300): string | null {
  if (raw === null || raw === undefined || raw === "") return null
  let text = raw instanceof Error ? `${raw.name}: ${raw.message}` : typeof raw === "string" ? raw : JSON.stringify(raw)
  text = text
    .replace(/Bearer\s+[\w.\-~+/=]+/gi, "Bearer [redacted]")
    .replace(/\b(re|sk|pk|whsec|rk)_[\w-]{6,}/g, "[redacted-key]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\b[a-f0-9]{24,}\b/gi, "[hex]")
    .replace(/(secret|token|password|key)=[^&\s]+/gi, "$1=[redacted]")
    .replace(/\s+/g, " ")
    .trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export function statusFromResponse(httpStatus: number, body: unknown): { status: CronRunStatus; error: string | null } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  if (httpStatus >= 400 || b.ok === false) {
    return { status: "error", error: summariseError(b.error ?? `HTTP ${httpStatus}`) }
  }
  // A paused /admin/comms channel is a no-op, not a successful run. The reason
  // goes in error_summary so the run history says why nothing happened.
  if (b.paused) return { status: "skipped", error: summariseError(`paused: channel ${String(b.paused)} is off in /admin/comms`) }
  if (b.held) return { status: "skipped", error: "held: outbound hold is on" }
  if (b.skipped) return { status: "skipped", error: typeof b.skipped === "string" ? summariseError(`skipped: ${b.skipped}`) : null }
  return { status: "ok", error: null }
}

type Logger = (msg: string, err?: unknown) => void

/**
 * Runs the job and records start/finish when a store is supplied. The job's
 * own Response (or thrown error) is returned/rethrown unchanged.
 */
export async function runWithLedger(
  job: string,
  route: string,
  store: CronLedgerStore | null,
  fn: () => Promise<Response>,
  opts: { now?: () => Date; log?: Logger } = {},
): Promise<Response> {
  const now = opts.now ?? (() => new Date())
  const log = opts.log ?? ((m, e) => console.error(m, e))
  const startedAt = now()
  let runId: number | null = null
  if (store) {
    try {
      runId = await store.start(job, route, startedAt)
    } catch (e) {
      log("[cron-ledger] start failed (job continues)", e)
    }
  }

  const record = async (result: Omit<CronRunFinish, "durationMs">) => {
    if (!store || runId === null) return
    const finishedAt = now()
    try {
      await store.finish(runId, { ...result, durationMs: finishedAt.getTime() - startedAt.getTime() }, finishedAt)
    } catch (e) {
      log("[cron-ledger] finish failed (job unaffected)", e)
    }
  }

  let res: Response
  try {
    res = await fn()
  } catch (e) {
    await record({ status: "error", httpStatus: null, errorSummary: summariseError(e) })
    throw e
  }

  if (store && runId !== null) {
    let body: unknown = null
    try {
      body = await res.clone().json()
    } catch {
      body = null
    }
    const { status, error } = statusFromResponse(res.status, body)
    await record({ status, httpStatus: res.status, errorSummary: error })
  }
  return res
}
