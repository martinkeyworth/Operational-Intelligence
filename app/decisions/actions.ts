"use server"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/access"
import { decide, resolveSubItem, setDecideBy } from "@/lib/decisions/decision-shared"
import { SEED_DECISIONS } from "@/lib/decisions/seed-shared"
import { appendEvent, loadEvents } from "@/lib/decisions/store"

const str = (f: FormData, k: string) => {
  const v = f.get(k)
  return typeof v === "string" ? v : ""
}

function back(id: string, q: { error?: string; done?: string }): never {
  const p = new URLSearchParams()
  if (q.error) p.set("error", q.error)
  if (q.done) p.set("done", q.done)
  redirect(`/decisions/${encodeURIComponent(id)}?${p.toString()}`)
}

async function run(formData: FormData, kind: "decide" | "resolve" | "decide-by") {
  const user = await requireUser()
  const id = str(formData, "decisionId")
  const d = SEED_DECISIONS.find((x) => x.id === id)
  if (!d) redirect("/decisions")
  const events = await loadEvents(user.id)
  const now = new Date()
  const res =
    kind === "decide"
      ? decide(d, events, { optionId: str(formData, "optionId"), reason: str(formData, "reason") }, user.email, now)
      : kind === "resolve"
        ? resolveSubItem(d, events, { subItemId: str(formData, "subItemId"), resolution: str(formData, "resolution") }, user.email, now)
        : setDecideBy(d, events, str(formData, "decideBy"), user.email, now)
  if (!res.ok) back(id, { error: res.error })
  const saved = await appendEvent(user.id, res.event)
  if (!saved.ok) back(id, { error: saved.error })
  revalidatePath("/decisions", "layout")
  back(id, { done: kind })
}

export async function decideAction(formData: FormData) {
  await run(formData, "decide")
}
export async function resolveSubItemAction(formData: FormData) {
  await run(formData, "resolve")
}
export async function setDecideByAction(formData: FormData) {
  await run(formData, "decide-by")
}
