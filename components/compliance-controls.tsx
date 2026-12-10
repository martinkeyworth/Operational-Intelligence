"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { raiseIssue, runChecksNow } from "@/app/admin/compliance/actions"

export function RunChecksButton() {
  const router = useRouter()
  const [msg, setMsg] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const res = await runChecksNow()
            setMsg(res.ok ? (res.message ?? "Done.") : res.error)
            router.refresh()
          })
        }
        className="h-10 w-full sm:w-auto"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
        Run checks now
      </Button>
      {msg && (
        <p role="status" className="text-xs text-muted-foreground">
          {msg}
        </p>
      )}
    </div>
  )
}

export function RaiseIssueForm({ people }: { people: { barberId: number; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  if (!open)
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} className="h-10 w-full sm:w-auto sm:self-start">
        Raise an issue
      </Button>
    )

  return (
    <form
      action={(fd) => {
        setError(null)
        startTransition(async () => {
          const res = await raiseIssue(fd)
          if (res.ok) {
            setOpen(false)
            router.refresh()
          } else setError(res.error)
        })
      }}
      className="flex flex-col gap-3 rounded-lg border border-border p-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ri-person" className="text-xs text-muted-foreground">About</Label>
          <select id="ri-person" name="barberId" required className="h-11 rounded-md border border-input bg-background px-3 text-base text-foreground">
            <option value="">Choose…</option>
            {people.map((p) => (
              <option key={p.barberId} value={p.barberId}>{p.name}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ri-sev" className="text-xs text-muted-foreground">Severity</Label>
          <select id="ri-sev" name="severity" defaultValue="medium" className="h-11 rounded-md border border-input bg-background px-3 text-base text-foreground">
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ri-week" className="text-xs text-muted-foreground">Week ending (optional, a Saturday)</Label>
          <Input id="ri-week" name="weekEnding" type="date" className="h-11 text-base" />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ri-title" className="text-xs text-muted-foreground">Title</Label>
        <Input id="ri-title" name="title" required minLength={5} maxLength={160} className="h-11 text-base" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ri-detail" className="text-xs text-muted-foreground">Detail</Label>
        <Textarea id="ri-detail" name="detail" maxLength={2000} rows={3} className="text-base" />
      </div>
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" disabled={pending} className="h-11 w-full sm:w-auto">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Raise issue"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)} className="h-11 w-full sm:w-auto">Cancel</Button>
      </div>
    </form>
  )
}
