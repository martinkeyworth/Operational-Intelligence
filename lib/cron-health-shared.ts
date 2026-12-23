/**
 * Per-job health from the cron register + the cron_runs ledger. Pure and
 * client-safe. One row per register entry: last run, last outcome, counts,
 * and the problems a reviewer needs to see (never run, errors, double fires,
 * paused).
 */
import { CRON_REGISTER, type CronEntry } from "./cron-register-shared"
import { cronJobName } from "./cron-ledger-shared"

export type LedgerRun = {
  job: string
  startedAt: string
  status: string
  errorSummary: string | null
}

export type JobHealth = {
  id: string
  job: string
  ukTime: string
  owner: CronEntry["owner"]
  runs: number
  ok: number
  skipped: number
  errors: number
  lastRunAt: string | null
  lastStatus: string | null
  lastNote: string | null
  lastErrorAt: string | null
  /** UK dates on which the job did real work (status ok) more than once. */
  doubleFireDays: string[]
  paused: boolean
  flags: ("never-run" | "error" | "double-fire" | "paused" | "error-then-recovered")[]
}

function ukDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso),
  )
}

/** Jobs that legitimately do real work many times a UK day. */
function multiRunPerDay(e: CronEntry): boolean {
  return e.uk.kind === "hourly" || e.uk.kind === "weekend-cadence"
}

export function jobKey(e: CronEntry): string {
  return cronJobName(e.route, e.step)
}

export function summariseCronHealth(runs: LedgerRun[], register: CronEntry[] = CRON_REGISTER): JobHealth[] {
  return register.map((e) => {
    const job = jobKey(e)
    const mine = runs.filter((r) => r.job === job).sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    const last = mine.at(-1) ?? null
    const errs = mine.filter((r) => r.status === "error")
    const okByDay = new Map<string, number>()
    for (const r of mine) if (r.status === "ok") okByDay.set(ukDate(r.startedAt), (okByDay.get(ukDate(r.startedAt)) ?? 0) + 1)
    const doubleFireDays = multiRunPerDay(e) ? [] : [...okByDay].filter(([, n]) => n > 1).map(([d]) => d)
    const paused = last?.status === "skipped" && (last.errorSummary ?? "").startsWith("paused:")

    const flags: JobHealth["flags"] = []
    if (mine.length === 0) flags.push("never-run")
    if (last?.status === "error") flags.push("error")
    else if (errs.length > 0) flags.push("error-then-recovered")
    if (doubleFireDays.length) flags.push("double-fire")
    if (paused) flags.push("paused")

    return {
      id: e.id,
      job,
      ukTime: e.ukTime,
      owner: e.owner,
      runs: mine.length,
      ok: mine.filter((r) => r.status === "ok").length,
      skipped: mine.filter((r) => r.status === "skipped").length,
      errors: errs.length,
      lastRunAt: last?.startedAt ?? null,
      lastStatus: last?.status ?? null,
      lastNote: last?.errorSummary ?? null,
      lastErrorAt: errs.at(-1)?.startedAt ?? null,
      doubleFireDays,
      paused,
      flags,
    }
  })
}
