import "server-only"
import { canManagePay } from "@/lib/access"
import type { AccessUser } from "@/lib/access-types"
import { loadRunInputs } from "@/lib/taxassist/inputs"
import { getStore, storeMode, type Store } from "@/lib/taxassist/store"
import {
  auditFor,
  buildSnapshot,
  followingPayWeek,
  payWeekEnding,
  planGeneration,
  type Actor,
  type Adjustment,
  type GenerateMode,
  type Run,
  type Viewer,
} from "@/lib/taxassist/run-shared"

export function viewerOf(user: AccessUser): Viewer {
  return { id: user.id, name: user.name || user.email, isHr: canManagePay(user) }
}

export type GenerateResult =
  | { ok: true; action: "created" | "reused"; run: Run; message: string }
  | { ok: false; error: string }

/** Generate (or reuse) a version for a week, persist it and audit it. */
export async function generateRun(args: {
  store: Store
  weekEnd: string
  mode: GenerateMode
  actor: Actor
  now?: Date
  adjustments?: Adjustment[]
  trigger?: Run["trigger"]
}): Promise<GenerateResult> {
  const now = args.now ?? new Date()
  if (!args.store.ready) return { ok: false, error: "Stage 15 migration not applied; nothing saved." }
  const inputs = await loadRunInputs(payWeekEnding(args.weekEnd))
  const snapshot = buildSnapshot(inputs, args.adjustments ?? [])
  const existing = await args.store.listRuns()
  const plan = planGeneration({ existing, snapshot, mode: args.mode, actor: args.actor, now, trigger: args.trigger })

  if (plan.action === "blocked") return { ok: false, error: plan.reason }
  if (plan.action === "reuse") {
    await args.store.audit(auditFor("generate-reused", plan.run, args.actor, now, plan.reason, { mode: args.mode }))
    return { ok: true, action: "reused", run: plan.run, message: plan.reason }
  }

  const created = await args.store.insert(plan.run, plan.supersede)
  if (!created) {
    const again = (await args.store.listRuns()).find((r) => r.idempotencyKey === plan.run.idempotencyKey)
    if (again) return { ok: true, action: "reused", run: again, message: `Version ${again.version} was already created (retry).` }
    return { ok: false, error: "Could not save the run. Try again." }
  }
  const action = plan.run.trigger === "edit" ? "edited" : plan.run.trigger === "regenerate" ? "regenerated" : "generated"
  const t = plan.run.snapshot.totals
  await args.store.audit(
    auditFor(action, plan.run, args.actor, now,
      `${action === "edited" ? "Edited" : action === "regenerated" ? "Regenerated" : "Generated"} v${plan.run.version} for week ending ${plan.run.weekEnd} (${plan.run.trigger}): ${t.employees} employee(s), gross £${t.gross.toFixed(2)}.`,
      { mode: args.mode, supersedes: plan.supersede, adjustments: args.adjustments?.length ?? 0 }),
  )
  for (const v of plan.supersede) {
    const old = existing.find((r) => r.weekEnd === plan.run.weekEnd && r.version === v)
    if (old) await args.store.audit(auditFor("superseded", { ...old, status: "superseded" }, args.actor, now, `v${v} superseded by v${plan.run.version}.`))
  }
  return { ok: true, action: "created", run: plan.run, message: `Created version ${plan.run.version}. It needs HR review.` }
}

/**
 * Saturday 00:00 UTC cron step. In preview / local this is always a dry run:
 * inputs are read and the snapshot is built, but nothing is saved and no email
 * is sent. In production it saves (idempotently) only once migrated.
 */
export async function scheduledGeneration(now = new Date(), opts: { dryRun?: boolean } = {}) {
  const week = followingPayWeek(now)
  const system: Actor = { id: null, name: "System (Saturday 00:00 UTC)" }
  if (opts.dryRun || storeMode() !== "database") {
    const snapshot = buildSnapshot(await loadRunInputs(week))
    return {
      ok: true,
      dryRun: true,
      reason: opts.dryRun
        ? "Dry run requested: inputs read, nothing saved, nothing sent."
        : "Not production: dry run, nothing saved, nothing sent.",
      weekStart: week.weekStart,
      weekEnd: week.weekEnd,
      employees: snapshot.totals.employees,
      gross: snapshot.totals.gross,
      exceptions: snapshot.exceptions.length,
      sent: 0,
    }
  }
  const store = await getStore("system")
  if (!store.ready) return { ok: true, dryRun: true, reason: "Stage 15 migration not applied: nothing saved.", weekEnd: week.weekEnd, sent: 0 }
  const res = await generateRun({ store, weekEnd: week.weekEnd, mode: "scheduled", actor: system, now })
  return res.ok
    ? { ok: true, dryRun: false, action: res.action, weekEnd: week.weekEnd, version: res.run.version, sent: 0 }
    : { ok: false, error: res.error, weekEnd: week.weekEnd, sent: 0 }
}
