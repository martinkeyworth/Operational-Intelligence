"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { reopenWeeklyHours } from "@/app/team/hours/actions"

export function HoursReopen({ hoursId }: { hoursId: number }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  return (
    <form
      action={(fd) => {
        setError(null)
        startTransition(async () => {
          const res = await reopenWeeklyHours(fd)
          if (res.ok) router.refresh()
          else setError(res.error)
        })
      }}
      className="flex flex-col gap-2 border-t border-border pt-4"
    >
      <input type="hidden" name="hoursId" value={hoursId} />
      <Label htmlFor="reopen-reason" className="text-xs text-muted-foreground">
        HR: reopen to correct (reason is kept on the record)
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id="reopen-reason" name="reason" required minLength={5} maxLength={300} className="h-11 flex-1 text-base" />
        <Button type="submit" variant="outline" disabled={pending} className="h-11 w-full sm:w-auto">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Reopen week"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}
