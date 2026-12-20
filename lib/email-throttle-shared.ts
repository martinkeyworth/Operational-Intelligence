// Central email throttle + 429 retry. Pure and clock-injectable so it can be
// unit tested; lib/email.ts wires it to real time and the Resend client.
//
// Resend allows 10 requests/second per team. We stay at 8/s by spacing request
// starts 125ms apart through one FIFO slot queue per server instance, so a
// burst (e.g. Promise.all over every owner) is queued, never dropped, and
// starts in call order. Only HTTP 429 is retried; every other failure keeps
// the old behaviour (fail once, logged once by the caller).

export const EMAIL_RATE_PER_SECOND = 8
export const EMAIL_MIN_SPACING_MS = Math.ceil(1000 / EMAIL_RATE_PER_SECOND)
export const EMAIL_MAX_ATTEMPTS = 4
export const EMAIL_BACKOFF_BASE_MS = 500
export const EMAIL_BACKOFF_MAX_MS = 8000
export const EMAIL_JITTER_MS = 250

export type Clock = { now: () => number; sleep: (ms: number) => Promise<void> }

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
}

/** FIFO slot scheduler: each call is given the next start time at least
 *  `spacingMs` after the previous one, and waits until then. */
export function createSlotScheduler(spacingMs: number, clock: Clock) {
  let nextAt = 0
  return async function acquire(): Promise<number> {
    const now = clock.now()
    const at = Math.max(now, nextAt)
    nextAt = at + spacingMs
    if (at > now) await clock.sleep(at - now)
    return at
  }
}

export function isRateLimited(err: { statusCode?: number | null; name?: string | null } | null | undefined): boolean {
  if (!err) return false
  return err.statusCode === 429 || err.name === "rate_limit_exceeded"
}

/** Retry-After is either delta-seconds or an HTTP date. Returns ms or null. */
export function parseRetryAfterMs(value: string | null | undefined, nowMs: number): number | null {
  if (!value) return null
  const v = value.trim()
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000)
  const at = Date.parse(v)
  return Number.isNaN(at) ? null : Math.max(0, at - nowMs)
}

/** Delay before the next attempt after `failedAttempt` (1-based) was rate limited.
 *  Honours Retry-After when present, else exponential backoff; always adds jitter
 *  and is capped so a cron invocation can't stall. */
export function retryDelayMs(failedAttempt: number, retryAfterMs: number | null, rand: number): number {
  const jitter = Math.floor(Math.max(0, Math.min(1, rand)) * EMAIL_JITTER_MS)
  const base =
    retryAfterMs != null
      ? retryAfterMs
      : EMAIL_BACKOFF_BASE_MS * 2 ** Math.max(0, failedAttempt - 1)
  return Math.min(EMAIL_BACKOFF_MAX_MS, base) + jitter
}

export type AttemptOutcome =
  | { kind: "sent" }
  | { kind: "rate-limited"; error: string; retryAfterMs: number | null }
  | { kind: "failed"; error: string }

export type FinalOutcome = { ok: true; attempts: number } | { ok: false; error: string; attempts: number; rateLimited: boolean }

/**
 * Run one logical send. Each attempt waits for a rate slot. A 429 waits
 * (Retry-After or backoff + jitter) and retries up to `maxAttempts`; any other
 * failure returns immediately. The caller logs the single final outcome, so a
 * retry never double-logs, and a 429 means Resend did not accept the message,
 * so a retry never double-sends (lib/email.ts also reuses one idempotency key).
 */
export async function runWithRateLimitRetry(
  attempt: () => Promise<AttemptOutcome>,
  deps: { acquire: () => Promise<unknown>; sleep: (ms: number) => Promise<void>; rand: () => number; maxAttempts?: number },
): Promise<FinalOutcome> {
  const max = Math.max(1, deps.maxAttempts ?? EMAIL_MAX_ATTEMPTS)
  for (let i = 1; i <= max; i++) {
    await deps.acquire()
    const r = await attempt()
    if (r.kind === "sent") return { ok: true, attempts: i }
    if (r.kind === "failed") return { ok: false, error: r.error, attempts: i, rateLimited: false }
    if (i === max) {
      return { ok: false, error: `${r.error} (still rate limited after ${max} attempts)`, attempts: i, rateLimited: true }
    }
    await deps.sleep(retryDelayMs(i, r.retryAfterMs, deps.rand()))
  }
  return { ok: false, error: "unreachable", attempts: max, rateLimited: false }
}
