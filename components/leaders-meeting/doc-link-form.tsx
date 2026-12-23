"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { linkMeetingDocument, type DocLinkState } from "@/app/leaders-meeting/actions"

export function DocLinkForm({ instanceId, kind, current }: { instanceId: number; kind: "agenda" | "minutes"; current: string | null }) {
  const [state, action, pending] = useActionState<DocLinkState, FormData>(linkMeetingDocument, null)
  const id = `doc-${kind}-${instanceId}`
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="instanceId" value={instanceId} />
      <input type="hidden" name="kind" value={kind} />
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {current ? "Replace Drive link" : "Paste Drive link"}
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id={id} name="url" type="url" required placeholder="https://docs.google.com/..." defaultValue={current ?? ""} className="sm:flex-1" />
        <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Saving..." : "Save link"}
        </Button>
      </div>
      {state && (
        <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>
          {state.message}
        </p>
      )}
    </form>
  )
}
