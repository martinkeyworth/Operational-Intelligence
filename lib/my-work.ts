import "server-only"
import { getActions, type ActionRow } from "@/lib/data"
import { FUNCTION_AREAS, canonicalAreaKey } from "@/lib/function-areas"
import type { AccessUser } from "@/lib/access-types"
import { getMyPayslipConfirmTasks } from "@/lib/payslip-confirm"
import type { ConfirmTask } from "@/lib/payslip-confirm-shared"
import { loadRoutedItems } from "@/lib/routing/server"
import { personalFor, type RoutedItem } from "@/lib/routing/routing-shared"

// ---------------------------------------------------------------------------
// "My actions" — ONLY what is routed to the signed-in user by the shared
// routing policy (lib/routing/routing-shared.ts). Seeing everything (CEO, HR,
// ops oversight) is NOT assignment: oversight lives on /my-work/oversight and
// never adds to this list, the badge, or a personal digest.
// ---------------------------------------------------------------------------

export type MyWorkReason = "Overdue" | "Due soon" | "Needs an owner" | "Open"

export type MyWorkItem = {
  id: number
  title: string
  areaKey: string
  areaLabel: string
  siteName: string | null
  entryType: string
  rag: ActionRow["rag"]
  status: string
  ownerLabel: string
  dueDate: string | null
  overdue: boolean
  daysOverdue: number
  escalated: boolean
  reasons: MyWorkReason[]
  routingReason: string
}

export type MyWorkSubmission = { key: string; label: string; detail: string; href: string; routingReason: string }

export type MyWorkRouted = { key: string; title: string; detail: string; href: string | null; reason: string }

export type MyWork = {
  assigned: MyWorkItem[]
  watch: MyWorkItem[]
  submissions: MyWorkSubmission[]
  payslipTasks: ConfirmTask[]
  holidays: MyWorkRouted[]
  /** The barber's OWN takings entry (daily + weekly). Never someone else's. */
  takings: MyWorkRouted[]
  /** Confirmations owed as a manager / site manager / dual role (e.g. confirm takings). */
  confirmations: MyWorkRouted[]
  /** Only ever non-empty for the unrouted-queue owner (Cosmin). */
  unrouted: MyWorkRouted[]
  totalCount: number
  weekLabel: string | null
}

import { isSelfTakingsKey } from "@/lib/takings-self-shared"

const areaLabel = (key: string) => FUNCTION_AREAS.find((a) => a.key === key)?.label ?? key

const daysUntilDue = (dueDate: string | null): number | null => {
  if (!dueDate) return null
  const due = new Date(dueDate + "T00:00:00")
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  return Math.round((due.getTime() - now.getTime()) / 86_400_000)
}

function reasonFor(a: ActionRow): MyWorkReason {
  if (a.overdue) return "Overdue"
  const d = daysUntilDue(a.dueDate)
  return d !== null && d <= 7 ? "Due soon" : "Open"
}

function toItem(a: ActionRow, reasons: MyWorkReason[], routingReason: string): MyWorkItem {
  const areaKey = canonicalAreaKey(a.functionArea)
  return {
    id: a.id,
    title: a.title,
    areaKey,
    areaLabel: areaLabel(areaKey),
    siteName: a.siteName,
    entryType: a.entryType ?? "Action",
    rag: a.rag,
    status: a.status,
    ownerLabel: a.ownerLabel,
    dueDate: a.dueDate,
    overdue: a.overdue,
    daysOverdue: a.daysOverdue,
    escalated: a.escalated,
    reasons,
    routingReason,
  }
}

const routed = (i: RoutedItem): MyWorkRouted => ({ key: i.key, title: i.title, detail: i.detail, href: i.href, reason: i.reason })

/** Build the personal list for the signed-in user from the shared routing. */
export async function getMyWork(user: AccessUser): Promise<MyWork> {
  const load = await loadRoutedItems({ payslipsFor: [user.id] })
  const mine = personalFor(user.id, load.items, load.dir)

  const actionById = new Map((await getActions()).map((a) => [a.id, a]))
  const assigned: MyWorkItem[] = []
  const watch: MyWorkItem[] = []
  const submissions: MyWorkSubmission[] = []
  const holidays: MyWorkRouted[] = []
  const unrouted: MyWorkRouted[] = []
  const takings: MyWorkRouted[] = []
  const confirmations: MyWorkRouted[] = []
  const payslipKeys = new Set<string>()
  const seenActions = new Set<number>()

  for (const i of mine) {
    if (i.unrouted) {
      unrouted.push(routed(i))
      continue
    }
    if (i.key.startsWith("action:")) {
      const id = Number(i.key.split(":")[1])
      const a = actionById.get(id)
      if (!a || seenActions.has(id)) continue
      seenActions.add(id)
      if (i.rule === "area-owner") watch.push(toItem(a, ["Needs an owner"], i.reason))
      else assigned.push(toItem(a, [reasonFor(a)], i.reason))
    } else if (i.key.startsWith("submission:")) {
      submissions.push({ key: i.key, label: i.title, detail: i.detail, href: i.href ?? "/data-entry", routingReason: i.reason })
    } else if (i.category === "Holiday") {
      holidays.push(routed(i))
    } else if (i.category === "Payslip") {
      payslipKeys.add(i.key)
    } else if (isSelfTakingsKey(i.key)) {
      if (i.ownerUserIds.includes(user.id)) takings.push(routed(i))
    } else {
      confirmations.push(routed(i))
    }
  }

  const payslipTasks = (await getMyPayslipConfirmTasks(user.id)).filter((t) =>
    payslipKeys.has(`payslip:${t.payslipId}:${t.side}`),
  )

  const rank: Record<string, number> = { Overdue: 0, "Due soon": 1, "Needs an owner": 2, Open: 3 }
  const sortItems = (a: MyWorkItem, b: MyWorkItem) =>
    (rank[a.reasons[0]] ?? 9) - (rank[b.reasons[0]] ?? 9) || b.daysOverdue - a.daysOverdue
  assigned.sort(sortItems)
  watch.sort(sortItems)

  return {
    assigned,
    watch,
    submissions,
    payslipTasks,
    holidays,
    takings,
    confirmations,
    unrouted,
    totalCount:
      assigned.length + watch.length + submissions.length + payslipTasks.length + holidays.length +
      takings.length + confirmations.length + unrouted.length,
    weekLabel: load.weekLabel,
  }
}
