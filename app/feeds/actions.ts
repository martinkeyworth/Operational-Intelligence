"use server"

import { revalidatePath } from "next/cache"
import { sql } from "drizzle-orm"
import { requireUser } from "@/lib/access"
import { canEnterManual, canReplayQueue } from "@/lib/feeds/access-shared"
import { kpiByKey, manualEntryError } from "@/lib/feeds/kpi-shared"
import { AREA_OWNERS } from "@/lib/feeds/registry-shared"
import { feedWriteBlock, rows } from "@/lib/feeds/schema"
import { replay } from "@/lib/feeds/store"
import { londonToday } from "@/lib/pay-rates"

export type ActionState = { ok: boolean; message?: string; error?: string }

/** Manual fallback: only manual-only KPIs, only the area owner, full provenance, audited, supersedes the previous value. */
export async function addManualValue(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser()
  const key = String(fd.get("kpiKey") ?? "")
  const def = kpiByKey(key)
  if (!def || !canEnterManual(user, def.area)) return { ok: false, error: "You can't enter values for this KPI." }
  const block = await feedWriteBlock()
  if (block) return { ok: false, error: block }
  const input = {
    value: Number(fd.get("value")),
    asOf: String(fd.get("asOf") ?? ""),
    reviewBy: String(fd.get("reviewBy") ?? ""),
    reasonNoApi: String(fd.get("reasonNoApi") ?? "").trim().slice(0, 500),
    sourceNote: String(fd.get("sourceNote") ?? "").trim().slice(0, 500),
  }
  const err = manualEntryError(def, input, londonToday())
  if (err) return { ok: false, error: err }

  const [row] = await rows(sql`
    insert into feed_manual_values (kpi_key, value, as_of, review_by, owner_email, reason_no_api, source_note, entered_by_user_id, entered_by_name)
    values (${key}, ${input.value}, ${input.asOf}::date, ${input.reviewBy}::date, ${AREA_OWNERS[def.area].email}, ${input.reasonNoApi}, ${input.sourceNote}, ${user.id}, ${user.name})
    returning id`)
  await rows(sql`update feed_manual_values set superseded_by_id = ${Number(row.id)} where kpi_key = ${key} and id <> ${Number(row.id)} and superseded_by_id is null`)
  await rows(sql`insert into feed_audit_log (actor_user_id, actor_name, action, detail) values (${user.id}, ${user.name}, 'manual-value', ${JSON.stringify({ kpiKey: key, id: Number(row.id), ...input })}::jsonb)`)
  revalidatePath("/feeds", "layout")
  return { ok: true, message: "Saved. It shows as manual and expires on the review date." }
}

export async function replayQueueItem(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser()
  if (!canReplayQueue(user)) return { ok: false, error: "Only ops can replay intake." }
  const id = Number(fd.get("queueId"))
  if (!Number.isInteger(id)) return { ok: false, error: "Bad item." }
  const res = await replay(id, { id: user.id, name: user.name })
  revalidatePath("/feeds/queue")
  return res.ok ? { ok: true, message: "Replayed and processed." } : { ok: false, error: res.error }
}
