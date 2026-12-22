"use client"

import { useActionState, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Inbox } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { logExternalInstruction, type ClosedLoopResult } from "@/app/actions/closed-loop"
import { EXTERNAL_INSTRUCTION_SOURCES } from "@/lib/closed-loop-shared"
import type { AssignableOwner } from "@/lib/data"

const AREAS = ["Strategy", "HR", "Marketing", "Capacity", "RTB", "Subletting", "Training", "Finance", "Governance", "Estate"]

const fieldClass =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** Turn an instruction given by email, phone or in a meeting into an owned, dated action. */
export function LogInstructionDialog({ owners }: { owners: AssignableOwner[] }) {
  const [open, setOpen] = useState(false)
  const [state, formAction, pending] = useActionState<ClosedLoopResult, FormData>(logExternalInstruction, { ok: false })
  const router = useRouter()

  useEffect(() => {
    if (state.ok) {
      setOpen(false)
      router.refresh()
    }
  }, [state, router])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" className="h-9 gap-2" />}>
        <Inbox className="h-4 w-4" />
        Log outside instruction
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form action={formAction}>
          <DialogHeader>
            <DialogTitle>Log an instruction sent outside the app</DialogTitle>
            <DialogDescription>
              Record an instruction given by email, phone or in a meeting so it has an owner, a due date and a way to close it. If it
              goes overdue it escalates to Cosmin (COO).
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="li-title">Action</Label>
              <Input id="li-title" name="title" maxLength={200} required placeholder="What needs to be done" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="li-description">Detail</Label>
              <Textarea id="li-description" name="description" maxLength={2000} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="li-owner">Owner</Label>
                <select id="li-owner" name="ownerUserId" required className={fieldClass} defaultValue="">
                  <option value="" disabled>
                    Choose an owner
                  </option>
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="li-due">Due date</Label>
                <Input id="li-due" name="dueDate" type="date" required />
              </div>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">Joint owners (optional)</legend>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {owners.map((o) => (
                  <label key={o.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="coOwnerUserIds" value={o.id} className="h-4 w-4" />
                    {o.name}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-2">
                <Label htmlFor="li-source">Came by</Label>
                <select id="li-source" name="source" className={fieldClass} defaultValue="Email">
                  {EXTERNAL_INSTRUCTION_SOURCES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="li-from">From</Label>
                <Input id="li-from" name="fromName" required maxLength={100} placeholder="e.g. Martin" />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="li-received">Received</Label>
                <Input id="li-received" name="receivedOn" type="date" />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="li-area">Area</Label>
              <select id="li-area" name="functionArea" className={fieldClass} defaultValue="Strategy">
                {AREAS.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="li-checklist">Checklist (one item per line, optional)</Label>
              <Textarea id="li-checklist" name="checklist" rows={3} />
            </div>
            {state.error ? (
              <p role="alert" className="text-sm text-destructive">
                {state.error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="submit" disabled={pending} className="w-full sm:w-auto">
              {pending ? "Saving…" : "Log action"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
