"use client"

import { useState, useTransition } from "react"
import { ClipboardPen, Mail, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import {
  forceSendPayConfirmationRequest,
  logExternalPayConfirmationRequest,
  sendPayConfirmationRequest,
} from "@/app/pay-oversight/request-actions"
import {
  EXTERNAL_NOTE_MAX,
  REQUEST_SOURCE_LABEL,
  type ExternalLogResult,
  type ForceSendResult,
  type RequestHistoryEntry,
  type RequestResult,
} from "@/lib/pay-confirm-request-shared"

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  })

function HistoryList({ history }: { history: RequestHistoryEntry[] }) {
  if (history.length === 0) {
    return <p className="text-xs text-muted-foreground">No pay-confirmation request sent yet.</p>
  }
  return (
    <ol aria-label="Request history, most recent first" className="flex flex-col gap-2">
      {history.map((h) => (
        <li
          key={`${h.source}-${h.id}`}
          className={`flex flex-col gap-1 rounded-md border px-3 py-2 text-xs leading-relaxed ${
            h.source === "external" ? "border-dashed border-border bg-muted" : "border-border bg-card"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={h.source === "external" ? "outline" : "secondary"}>
              {h.source === "app" && h.chase ? "24-hour chase — sent by the app" : REQUEST_SOURCE_LABEL[h.source]}
            </Badge>
            <span className="text-muted-foreground">{when(h.at)}</span>
          </div>
          {h.source === "app" ? (
            <span className="text-foreground">
              App email ({h.status}) · email log #{h.id}
            </span>
          ) : h.source === "override" ? (
            <>
              <span className="text-foreground">
                Week ending {h.weekEnding} · {h.sent ? "email sent" : "send failed"}
                {h.emailLogId ? ` · email log #${h.emailLogId}` : ""}
              </span>
              <span className="text-muted-foreground">
                Triggered by {h.triggeredBy} · audit #{h.id}
              </span>
            </>
          ) : (
            <>
              <span className="text-foreground">{h.note}</span>
              <span className="text-muted-foreground">
                Logged by {h.loggedBy} · audit #{h.id}
              </span>
            </>
          )}
        </li>
      ))}
    </ol>
  )
}

export function PayConfirmRequestButton({
  personId,
  personName,
  outstanding,
  maskedRecipient,
  history,
  showStandard = true,
  forceSend = null,
}: {
  personId: number
  personName: string
  outstanding: number
  maskedRecipient: string | null
  history: RequestHistoryEntry[]
  /** The existing owner controls (normal send + log outside the app). Unchanged when true. */
  showStandard?: boolean
  /** HR-only override. Pass only for HR users — the control is not rendered otherwise. */
  forceSend?: { weekEnding: string | null } | null
}) {
  const [confirming, setConfirming] = useState(false)
  const [logging, setLogging] = useState(false)
  const [note, setNote] = useState("")
  const [result, setResult] = useState<RequestResult | null>(null)
  const [logResult, setLogResult] = useState<ExternalLogResult | null>(null)
  const [forcing, setForcing] = useState(false)
  const [forceResult, setForceResult] = useState<ForceSendResult | null>(null)
  const [pending, start] = useTransition()

  const forceSendNow = () =>
    start(async () => {
      const r = await forceSendPayConfirmationRequest(personId)
      setForceResult(r)
      setForcing(false)
    })

  const send = () =>
    start(async () => {
      const r = await sendPayConfirmationRequest(personId)
      setResult(r)
      setConfirming(false)
    })

  const log = () =>
    start(async () => {
      const r = await logExternalPayConfirmationRequest(personId, note)
      setLogResult(r)
      if (r.ok) {
        setNote("")
        setLogging(false)
      }
    })

  const noteId = `ext-note-${personId}`

  return (
    <div className="flex w-full flex-col gap-3 text-sm md:max-w-md">
      <HistoryList history={history} />

      {showStandard && (
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {!maskedRecipient ? (
          <p className="text-xs text-destructive">No app login email — cannot send from the app.</p>
        ) : (
          !confirming && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              disabled={pending || outstanding === 0}
              onClick={() => setConfirming(true)}
            >
              <Mail className="h-4 w-4" aria-hidden="true" />
              Email pay-confirmation request
            </Button>
          )
        )}
        {!logging && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full sm:w-auto"
            disabled={pending}
            onClick={() => {
              setLogging(true)
              setLogResult(null)
            }}
          >
            <ClipboardPen className="h-4 w-4" aria-hidden="true" />
            Log a request sent outside the app
          </Button>
        )}
      </div>
      )}

      {forceSend && maskedRecipient && !forcing && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="w-full sm:w-auto sm:self-start"
          disabled={pending || !forceSend.weekEnding}
          onClick={() => {
            setForcing(true)
            setForceResult(null)
          }}
        >
          <Send className="h-4 w-4" aria-hidden="true" />
          Send request anyway
        </Button>
      )}
      {forceSend && !forceSend.weekEnding && (
        <p className="text-xs text-muted-foreground">No unconfirmed finished week with pay calculated to request.</p>
      )}

      {forcing && forceSend?.weekEnding && maskedRecipient && (
        <div role="group" aria-label="Confirm force-send" className="flex flex-col gap-2 rounded-md border border-border p-3">
          <p className="leading-relaxed text-foreground">
            HR override: send the standard pay-confirmation email to {personName} at {maskedRecipient} for week ending{" "}
            {forceSend.weekEnding}, even though it is not yet listed as outstanding?
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {personName} still confirms with their own login. The payment must still be recorded by HR before the week
            can be confirmed and closed. Your name and the time are saved to the record.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="button" size="sm" onClick={forceSendNow} disabled={pending}>
              {pending ? "Sending…" : "Send request anyway"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setForcing(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {forceResult && (
        <div
          role="status"
          className={`text-xs leading-relaxed ${forceResult.ok ? "text-foreground" : "text-destructive"}`}
        >
          {forceResult.ok
            ? `Force-sent to ${forceResult.maskedRecipient} for week ending ${forceResult.weeks.join(", ")} · email log #${forceResult.emailLogId ?? "?"} · audit #${forceResult.auditId}`
            : `Not sent: ${forceResult.error}`}
        </div>
      )}

      {confirming && maskedRecipient && (
        <div role="group" aria-label="Confirm send" className="flex flex-col gap-2 rounded-md border border-border p-3">
          <p className="leading-relaxed text-foreground">
            Send one email to {personName} at {maskedRecipient} listing {outstanding} outstanding{" "}
            {outstanding === 1 ? "week" : "weeks"}?
            {history.length > 0 ? " A request has already been made before." : ""}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="button" size="sm" onClick={send} disabled={pending}>
              {pending ? "Sending…" : "Send email"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {logging && (
        <form
          aria-label="Log a request sent outside the app"
          className="flex flex-col gap-2 rounded-md border border-dashed border-border p-3"
          onSubmit={(e) => {
            e.preventDefault()
            log()
          }}
        >
          <Label htmlFor={noteId} className="text-xs">
            Note (required): channel and detail
          </Label>
          <Textarea
            id={noteId}
            required
            maxLength={EXTERNAL_NOTE_MAX}
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Sent from HR@ email, 21 Dec 2026"
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Records the request only. No email is sent and no pay confirmation changes. Your name and the time are
            saved with it.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" size="sm" disabled={pending || note.trim().length === 0}>
              {pending ? "Saving…" : "Save log entry"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setLogging(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {result && (
        <div role="status" className={`text-xs leading-relaxed ${result.ok ? "text-foreground" : "text-destructive"}`}>
          {result.ok ? (
            <>
              Sent to {result.maskedRecipient} · email log #{result.emailLogId ?? "?"} · weeks ending{" "}
              {result.weeks.join(", ")}
            </>
          ) : (
            <>
              Not sent: {result.error}
              {result.emailLogId ? ` (email log #${result.emailLogId})` : ""}
            </>
          )}
        </div>
      )}
      {logResult && (
        <div
          role="status"
          className={`text-xs leading-relaxed ${logResult.ok ? "text-foreground" : "text-destructive"}`}
        >
          {logResult.ok ? `Logged by ${logResult.loggedBy} at ${when(logResult.at)}.` : `Not logged: ${logResult.error}`}
        </div>
      )}
    </div>
  )
}
