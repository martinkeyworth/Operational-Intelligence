"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/access"
import {
  canManageItem,
  canMerge,
  canRaise,
  closeItem,
  dedupeDecision,
  findDuplicates,
  mergeItems,
  recordDecision,
  recordRetest,
  transition,
  validateDraft,
  type DecisionNeed,
  type Level,
  type RaidDraft,
  type RaidItem,
  type RaidRetest,
  type RaidSource,
  type RaidState,
  type RaidType,
} from "@/lib/raid/raid-shared"
import type { FeedArea } from "@/lib/feeds/registry-shared"
import { raidWriteBlock } from "@/lib/raid/schema"
import { insertItem, loadRaid, persistDelta } from "@/lib/raid/store"

export type RaidActionState = { ok: boolean; message?: string; error?: string; errors?: string[]; duplicates?: { id: number; ref: string; why: string; strength: string }[] }

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim()
const opt = (fd: FormData, k: string) => s(fd, k) || null
const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean)

/** Checks passed; the only thing stopping the write is preview or the pending migration. */
const notSaved = (block: string): RaidActionState => ({ ok: false, error: `All checks passed, but nothing was saved. ${block}` })

function draftFrom(fd: FormData): Partial<RaidDraft> {
  const srcKind = s(fd, "sourceKind")
  const source: RaidSource =
    srcKind === "feed"
      ? { kind: "feed", feedId: s(fd, "feedId"), exceptionKind: s(fd, "exceptionKind") }
      : { kind: (srcKind || "review") as "review", detail: s(fd, "sourceDetail") }
  const decision: DecisionNeed =
    s(fd, "decisionNeeded") === "yes"
      ? { needed: true, what: s(fd, "decisionWhat"), by: s(fd, "decisionBy"), byDate: s(fd, "decisionByDate") }
      : s(fd, "decisionNeeded") === "no"
        ? { needed: false }
        : (undefined as unknown as DecisionNeed)
  const site = s(fd, "siteId")
  return {
    type: s(fd, "type") as RaidType,
    title: s(fd, "title").slice(0, 200),
    description: s(fd, "description").slice(0, 4000),
    ownerName: s(fd, "ownerName").slice(0, 120),
    ownerEmail: s(fd, "ownerEmail").toLowerCase().slice(0, 200),
    area: s(fd, "area") as FeedArea,
    siteId: site && Number.isInteger(Number(site)) ? Number(site) : null,
    impact: s(fd, "impact") as Level,
    severity: s(fd, "severity") as Level,
    likelihood: (opt(fd, "likelihood") as Level | null) ?? null,
    dueDate: s(fd, "dueDate"),
    reviewDate: s(fd, "reviewDate"),
    source,
    links: { kpiKey: opt(fd, "kpiKey"), personId: opt(fd, "personId"), project: opt(fd, "project") },
    nextAction: s(fd, "nextAction").slice(0, 1000),
    decision,
  }
}

export async function createRaidItem(_p: RaidActionState, fd: FormData): Promise<RaidActionState> {
  const user = await requireUser()
  const draft = draftFrom(fd)
  if (!canRaise(user, draft.area as FeedArea, draft.siteId ?? null)) return { ok: false, error: "You can't raise RAID items for this area." }
  const errors = validateDraft(draft)
  if (errors.length) return { ok: false, error: "Some required fields are missing.", errors: errors.map((e) => e.message) }
  const { items } = await loadRaid()
  const matches = findDuplicates(draft as RaidDraft, items)
  const dedupe = dedupeDecision(matches, s(fd, "createAnyway") === "yes")
  if (!dedupe.ok) return { ok: false, error: dedupe.error, duplicates: matches.map(({ id, ref, why, strength }) => ({ id, ref, why, strength })) }
  const block = await raidWriteBlock()
  if (block) return notSaved(block)
  try {
    const id = await insertItem(draft as RaidDraft, user.name)
    revalidatePath("/raid", "layout")
    return { ok: true, message: `Raised as item #${id}.` }
  } catch (e) {
    console.error("[raid] create failed", e)
    return { ok: false, error: "Couldn't save: a matching live item may already exist." }
  }
}

/** Loads the item, checks access, runs one pure rule, then persists the delta. */
async function onItem(
  fd: FormData,
  rule: (item: RaidItem, actor: string, nowMs: number, all: RaidItem[]) => { ok: true; value: RaidItem } | { ok: false; error: string; errors?: string[] },
  okMessage: string,
): Promise<RaidActionState> {
  const user = await requireUser()
  const id = Number(fd.get("id"))
  const { items } = await loadRaid()
  const item = items.find((i) => i.id === id)
  if (!item || !canManageItem(user, item)) return { ok: false, error: "You can't change this item." }
  const now = Date.now()
  const res = rule(item, user.name, now, items)
  if (!res.ok) return { ok: false, error: res.error, errors: res.errors }
  const block = await raidWriteBlock()
  if (block) return notSaved(block)
  await persistDelta(item, res.value)
  revalidatePath("/raid", "layout")
  return { ok: true, message: okMessage }
}

export async function moveRaidItem(_p: RaidActionState, fd: FormData) {
  return onItem(fd, (i, actor, now) => transition(i, s(fd, "to") as RaidState, actor, s(fd, "reason"), now), "Status updated.")
}

export async function recordRaidDecision(_p: RaidActionState, fd: FormData) {
  return onItem(
    fd,
    (i, actor, now) =>
      recordDecision(
        i,
        {
          options: lines(s(fd, "options")),
          decision: s(fd, "decision"),
          decisionMaker: s(fd, "decisionMaker"),
          date: s(fd, "date"),
          rationale: s(fd, "rationale"),
          resultingActions: lines(s(fd, "resultingActions")),
        },
        actor,
        now,
      ),
    "Decision recorded.",
  )
}

export async function recordRaidRetest(_p: RaidActionState, fd: FormData) {
  return onItem(fd, (i, actor, now) => recordRetest(i, { actor, result: s(fd, "result") as RaidRetest["result"], evidence: s(fd, "evidence") }, now), "Retest recorded.")
}

export async function closeRaidItem(_p: RaidActionState, fd: FormData) {
  return onItem(
    fd,
    (i, actor, now) => closeItem(i, { actor, evidence: s(fd, "evidence"), residual: s(fd, "residual"), retestOutcome: (opt(fd, "retestOutcome") as RaidRetest["result"] | null) ?? null }, now),
    "Closed.",
  )
}

export async function mergeRaidItem(_p: RaidActionState, fd: FormData): Promise<RaidActionState> {
  const user = await requireUser()
  const { items } = await loadRaid()
  const dup = items.find((i) => i.id === Number(fd.get("id")))
  const keep = items.find((i) => i.id === Number(fd.get("intoId")))
  if (!dup || !keep || !canMerge(user, dup) || !canMerge(user, keep)) return { ok: false, error: "You can't merge these items." }
  const res = mergeItems(keep, dup, user.name, s(fd, "reason"), Date.now())
  if (!res.ok) return { ok: false, error: res.error }
  const block = await raidWriteBlock()
  if (block) return notSaved(block)
  await persistDelta(keep, res.value.keep, dup.id)
  await persistDelta(dup, res.value.dup)
  revalidatePath("/raid", "layout")
  return { ok: true, message: `Merged into ${keep.ref}. Both histories kept.` }
}
