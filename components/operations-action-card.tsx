"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Card } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  setActionStatus,
  assignActionOwner,
  setActionRisk,
  setActionDueDate,
  editActionDetails,
} from "@/app/actions/governance"
import type { ActionRow, AssignableOwner } from "@/lib/data"
import { AlertTriangle, Flag, Clock } from "lucide-react"
import { ageDaysLabel, escalationStateLabel } from "@/lib/routing/ageing-shared"
import { EditActionDialog } from "@/components/edit-action-dialog"

const STATUSES = ["Open", "In Progress", "Blocked", "Closed"]
const PRIORITIES = ["High", "Medium", "Low"]
const UNASSIGNED = "__none__"

/** Editable operational-meeting card. All edits write back to the action register. */
export function OperationsActionCard({
  action,
  owners,
}: {
  action: ActionRow
  owners: AssignableOwner[]
}) {
  const [status, setStatus] = useState(action.status)
  const [ownerId, setOwnerId] = useState(action.ownerUserId ?? UNASSIGNED)
  const [isRisk, setIsRisk] = useState(action.isRisk)
  const [dueDate, setDueDate] = useState(action.dueDate ?? "")
  const [priority, setPriority] = useState(action.priority)
  const [pending, startTransition] = useTransition()
  const router = useRouter()

  function run(fn: () => Promise<void | { error?: string }>) {
    startTransition(async () => {
      const result = await fn()
      if (result && result.error) window.alert(result.error)
      router.refresh()
    })
  }

  function changeStatus(next: string | null) {
    if (!next) return
    setStatus(next)
    const fd = new FormData()
    fd.set("id", String(action.id))
    fd.set("status", next)
    run(() => setActionStatus(fd))
  }

  function changeOwner(next: string | null) {
    if (!next) return
    setOwnerId(next)
    const fd = new FormData()
    fd.set("id", String(action.id))
    fd.set("ownerUserId", next === UNASSIGNED ? "" : next)
    run(() => assignActionOwner(fd))
  }

  function toggleRisk() {
    const next = !isRisk
    setIsRisk(next)
    const fd = new FormData()
    fd.set("id", String(action.id))
    fd.set("isRisk", String(next))
    run(() => setActionRisk(fd))
  }

  function changeDueDate(next: string) {
    setDueDate(next)
    const fd = new FormData()
    fd.set("id", String(action.id))
    fd.set("dueDate", next)
    run(() => setActionDueDate(fd))
  }

  function changePriority(next: string | null) {
    if (!next) return
    setPriority(next)
    const fd = new FormData()
    fd.set("id", String(action.id))
    fd.set("title", action.title)
    fd.set("description", action.description ?? "")
    fd.set("priority", next)
    run(() => editActionDetails(fd))
  }

  return (
    <Card
      className={`p-4 ${status === "Closed" ? "opacity-55" : ""} ${pending ? "opacity-70" : ""}`}
    >
      <div className="flex items-start gap-3">
        {action.escalated && status !== "Closed" && (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rag-red" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-foreground">{action.title}</p>
            {isRisk && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rag-red/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rag-red">
                <Flag className="h-3 w-3" />
                Risk
              </span>
            )}
            <span className="ml-auto">
              <EditActionDialog action={action} />
            </span>
          </div>
          {action.description && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {action.description}
            </p>
          )}
          <p className="mt-1.5 text-xs text-muted-foreground">
            {action.functionArea} · {action.siteName ?? "Group"}
          </p>
          {action.overdue && status !== "Closed" && (
            <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-rag-red/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rag-red">
              <Clock className="h-3 w-3" />
              {action.daysOverdue} day{action.daysOverdue === 1 ? "" : "s"} overdue
            </span>
          )}
          {status !== "Closed" && (
            <p className="mt-1 text-xs text-muted-foreground">
              {ageDaysLabel(action.daysOverdue)} · {escalationStateLabel(action.daysOverdue, action.escalated)}
            </p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            

            <Select value={priority} onValueChange={changePriority} disabled={pending}>
              <SelectTrigger className="h-8 w-[110px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRIORITIES.map((p) => (
                  <SelectItem key={p} value={p} className="text-xs">
                    {p} priority
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="inline-flex items-center gap-1.5">
              <Clock
                className={`h-3.5 w-3.5 ${action.overdue ? "text-rag-red" : "text-muted-foreground"}`}
              />
              <input
                type="date"
                value={dueDate}
                disabled={pending}
                onChange={(e) => changeDueDate(e.target.value)}
                aria-label="Due date"
                className={`h-8 w-[150px] rounded-md border bg-transparent px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  action.overdue
                    ? "border-rag-red/50 text-rag-red"
                    : "border-border"
                }`}
              />
            </div>

            <Select value={status} onValueChange={changeStatus} disabled={pending}>
              <SelectTrigger className="h-8 w-[140px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => (
                  <SelectItem key={s} value={s} className="text-xs">
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={ownerId} onValueChange={changeOwner} disabled={pending}>
              <SelectTrigger className="h-8 w-[160px] text-xs">
                <SelectValue placeholder="Assign owner">
                  {(val: string) =>
                    val === UNASSIGNED
                      ? "Unassigned"
                      : (owners.find((o) => o.id === val)?.name ?? "Unassigned")
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={UNASSIGNED} className="text-xs">
                  Unassigned
                </SelectItem>
                {owners.map((o) => (
                  <SelectItem key={o.id} value={o.id} className="text-xs">
                    {o.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <button
              type="button"
              onClick={toggleRisk}
              disabled={pending}
              aria-pressed={isRisk}
              title={isRisk ? "Remove from risk register" : "Flag as risk"}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors ${
                isRisk
                  ? "border-rag-red/40 bg-rag-red/10 text-rag-red"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              <Flag className="h-3.5 w-3.5" />
              {isRisk ? "Risk" : "Flag risk"}
            </button>
          </div>
        </div>
      </div>
    </Card>
  )
}
