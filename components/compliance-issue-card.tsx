"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { closeIssue, reopenIssue } from "@/app/admin/compliance/actions"
import { issueLabel, type ComplianceIssue } from "@/lib/compliance-shared"
import { fmtDay } from "@/lib/pay-shared"

const SEVERITY_CLASS: Record<string, string> = {
  high: "bg-destructive text-destructive-foreground",
  medium: "bg-primary text-primary-foreground",
  low: "bg-secondary text-secondary-foreground",
}

export function ComplianceIssueCard({ issue, showPerson = true }: { issue: ComplianceIssue; showPerson?: boolean }) {
  const router = useRouter()
  const [mode, setMode] = useState<null | "resolved" | "dismissed" | "reopen">(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function submit(fd: FormData) {
    setError(null)
    startTransition(async () => {
      const res = mode === "reopen" ? await reopenIssue(fd) : await closeIssue(fd)
      if (res.ok) {
        setMode(null)
        if ("message" in res && res.message) setError(res.message)
        router.refresh()
      } else setError(res.error)
    })
  }

  const open = issue.status === "open"

  return (
    <li className={`flex flex-col gap-3 rounded-lg border border-border p-4 ${open ? "" : "opacity-75"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${SEVERITY_CLASS[issue.severity]}`}>
          {issue.severity}
        </span>
        <span className="text-xs font-medium text-muted-foreground">{issueLabel(issue.kind)}</span>
        {issue.weekEnding && <span className="text-xs text-muted-foreground">· w/e {fmtDay(issue.weekEnding)}</span>}
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold leading-relaxed text-foreground">{issue.title}</p>
        {showPerson && (
          <Link href={`/admin/compliance/${issue.barberId}`} className="text-sm text-primary underline-offset-4 hover:underline">
            {issue.barberName} · {issue.siteName}
          </Link>
        )}
        {issue.detail && <p className="text-sm leading-relaxed text-muted-foreground">{issue.detail}</p>}
      </div>

      {open && issue.closureRequestedAt && (
        <p className="rounded-md border border-border bg-secondary px-3 py-2 text-sm leading-relaxed text-foreground">
          <span className="font-semibold">Closure without payment requested</span> by {issue.closureRequestedByName} on{" "}
          {fmtDay(issue.closureRequestedAt.slice(0, 10))}: {issue.closureReason}. A different HR person must approve it.
        </p>
      )}

      {!open && (
        <p className="rounded-md bg-secondary px-3 py-2 text-sm leading-relaxed text-foreground">
          <span className="font-semibold capitalize">{issue.status}</span> by {issue.resolvedByName}
          {issue.resolvedAt ? ` on ${fmtDay(issue.resolvedAt.slice(0, 10))}` : ""}: {issue.resolutionNote}
        </p>
      )}

      {mode === null ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          {open ? (
            <>
              <Button size="sm" onClick={() => setMode("resolved")} className="h-10 w-full sm:w-auto">
                Resolve
              </Button>
              <Button size="sm" variant="outline" onClick={() => setMode("dismissed")} className="h-10 w-full sm:w-auto">
                Not an issue
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setMode("reopen")} className="h-10 w-full sm:w-auto">
              Reopen
            </Button>
          )}
        </div>
      ) : (
        <form action={submit} className="flex flex-col gap-2">
          <input type="hidden" name="issueId" value={issue.id} />
          {mode !== "reopen" && <input type="hidden" name="outcome" value={mode} />}
          <Label htmlFor={`issue-note-${issue.id}`} className="text-sm">
            {mode === "reopen" ? "Why is it being reopened?" : "What did you check, and what was done?"}
          </Label>
          <Textarea
            id={`issue-note-${issue.id}`}
            name={mode === "reopen" ? "reason" : "note"}
            required
            minLength={5}
            maxLength={1000}
            rows={3}
            className="text-base"
          />
          {error && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" disabled={pending} className="h-10 w-full sm:w-auto">
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Save"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setMode(null)} className="h-10 w-full sm:w-auto">
              Cancel
            </Button>
          </div>
        </form>
      )}
    </li>
  )
}
