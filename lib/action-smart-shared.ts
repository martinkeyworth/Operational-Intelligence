/**
 * SMART rule for actions (27 Dec 2026 brief). Pure: shared by the save paths
 * (which refuse a new or edited action that fails it) and the read-only audit
 * of existing open actions (which only reports exceptions, never rewrites).
 *
 * - Specific: the title starts with what will be done (an action verb) and is
 *   at least three words.
 * - Measurable: a stated outcome — a "Done when:" line in the description, or
 *   at least one checklist item.
 * - Time-bound: an action date (due date).
 * - Owned: a named owner login, so it lands in that person's My actions.
 */

export const DONE_WHEN_PREFIX = "Done when:"

const ACTION_VERBS = new Set(
  [
    "add", "agree", "allocate", "apply", "appoint", "approve", "arrange", "assess", "assign", "audit", "book", "brief",
    "build", "calculate", "call", "cancel", "capture", "chase", "check", "clear", "close", "collect", "complete",
    "confirm", "connect", "contact", "correct", "create", "decide", "define", "deliver", "draft", "drive", "email",
    "enter", "escalate", "file", "fill", "finalise", "finish", "fix", "get", "hire", "hold", "implement", "interview",
    "introduce", "investigate", "issue", "launch", "list", "load", "log", "meet", "move", "notify", "obtain", "onboard",
    "order", "pay", "plan", "post", "prepare", "present", "print", "produce", "publish", "raise", "reallocate", "recalculate",
    "reconcile", "record", "recover", "recruit", "reduce", "refund", "register", "reissue", "remove", "renew",
    "replace", "report", "request", "resolve", "review", "run", "schedule", "send", "set", "settle", "share", "sign",
    "source", "start", "stop", "submit", "train", "transfer", "update", "upload", "verify", "write",
  ],
)

export type SmartInput = {
  title: string
  description: string | null
  checklist: { label: string }[] | null
  dueDate: string | null
  ownerUserId: string | null
}

export type SmartElement = "specific" | "measurable" | "time-bound" | "owner"

export type SmartResult = { ok: boolean; missing: { element: SmartElement; detail: string }[] }

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean)

/** First word of the title, ignoring a leading "Outstanding action:"-style label. */
function leadVerb(title: string): string {
  const first = words(title.replace(/^outstanding action:\s*/i, ""))[0] ?? ""
  return first.toLowerCase().replace(/[^a-z]/g, "")
}

/** Splits the stored description into its body and the "Done when:" outcome line. */
export function splitDoneWhen(description: string | null): { body: string; doneWhen: string } {
  const text = description ?? ""
  const lines = text.split(/\r?\n/)
  const at = lines.findIndex((l) => l.trim().toLowerCase().startsWith(DONE_WHEN_PREFIX.toLowerCase()))
  if (at === -1) return { body: text.trim(), doneWhen: "" }
  const doneWhen = lines[at].trim().slice(DONE_WHEN_PREFIX.length).trim()
  const body = [...lines.slice(0, at), ...lines.slice(at + 1)].join("\n").trim()
  return { body, doneWhen }
}

/** Stores the outcome as a "Done when:" line at the end of the description. */
export function joinDoneWhen(body: string, doneWhen: string): string | null {
  const b = body.trim()
  const d = doneWhen.trim()
  if (!d) return b || null
  return b ? `${b}\n\n${DONE_WHEN_PREFIX} ${d}` : `${DONE_WHEN_PREFIX} ${d}`
}

export function checkSmart(a: SmartInput): SmartResult {
  const missing: SmartResult["missing"] = []
  const title = a.title.trim()
  if (words(title).length < 3 || !ACTION_VERBS.has(leadVerb(title)))
    missing.push({ element: "specific", detail: "Title does not start with what will be done (an action verb, at least three words)" })
  const hasOutcome = splitDoneWhen(a.description).doneWhen.length > 0 || (a.checklist ?? []).some((c) => c.label.trim())
  if (!hasOutcome) missing.push({ element: "measurable", detail: 'No measurable outcome ("Done when:" line or checklist)' })
  if (!a.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(a.dueDate)) missing.push({ element: "time-bound", detail: "No action date" })
  if (!a.ownerUserId) missing.push({ element: "owner", detail: "No named owner login" })
  return { ok: missing.length === 0, missing }
}

/** One plain sentence for a save that was refused. */
export function smartError(r: SmartResult): string {
  return `Not saved — this action must be SMART. Missing: ${r.missing.map((m) => m.detail.toLowerCase()).join("; ")}.`
}
