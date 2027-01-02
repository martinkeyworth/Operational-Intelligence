"use client"

import { useActionState } from "react"
import Link from "next/link"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { confirmStanding, type StandingFormState } from "@/app/nmw/standing-actions"
import type { StandingKindView } from "@/lib/nmw/standing"
import type { StandingSide, StandingSideState } from "@/lib/nmw/nmw-shared"

const STATE_LABEL: Record<StandingSideState["state"], string> = {
  confirmed: "Confirmed",
  reconfirm: "Needs re-confirming",
  outstanding: "Outstanding",
  unable: "Can't confirm in app",
}

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })

function SideStatus({ label, s }: { label: string; s: StandingSideState }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <Badge variant={s.state === "confirmed" ? "secondary" : s.state === "unable" ? "outline" : "destructive"}>{STATE_LABEL[s.state]}</Badge>
      </div>
      {s.byName && s.at && (
        <p className="text-xs text-muted-foreground">
          {s.state === "confirmed" ? "By" : "Last confirmed by"} {s.byName}, {fmtWhen(s.at)}
        </p>
      )}
      {s.note && <p className="text-xs text-muted-foreground">{s.note}</p>}
    </div>
  )
}

function ConfirmForm({ barberId, k, side, statement, block }: { barberId: number; k: StandingKindView; side: StandingSide; statement: string; block: string | null }) {
  const [state, action, pending] = useActionState<StandingFormState, FormData>(confirmStanding, { ok: false })
  if (state.ok) return <p className="text-sm text-foreground" role="status">{state.message}</p>
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="kind" value={k.kind} />
      <input type="hidden" name="side" value={side} />
      <input type="hidden" name="fingerprint" value={k.fingerprint} />
      <label className="flex items-start gap-2 text-sm leading-relaxed text-foreground">
        <input type="checkbox" name="agree" required className="mt-1 size-4 accent-primary" disabled={Boolean(block)} />
        <span>{statement}</span>
      </label>
      <Button type="submit" size="sm" className="w-full sm:w-auto sm:self-start" disabled={pending || Boolean(block)}>
        {pending ? "Saving…" : side === "hr" ? "Confirm as HR" : "Confirm"}
      </Button>
      {block && <p className="text-xs text-muted-foreground">{block}</p>}
      {state.error && <p className="text-sm text-destructive" role="alert">{state.error}</p>}
    </form>
  )
}

export function StandingConfirmationsCard({
  barberId,
  kinds,
  mode,
  statements,
  canHr,
  canIndividual,
  writeBlock,
  schemaReady,
  payQueryHref = null,
}: {
  payQueryHref?: string | null
  barberId: number
  kinds: StandingKindView[]
  mode: "self" | "hr"
  statements: Record<string, Record<StandingSide, string>>
  canHr: boolean
  canIndividual: boolean
  writeBlock: string | null
  schemaReady: boolean
}) {
  return (
    <Card id="standing-confirmations" className="flex scroll-mt-24 flex-col gap-4 p-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-foreground">{mode === "self" ? "Confirm your contract and holidays" : "Standing confirmations"}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {mode === "self"
            ? "Check the terms below. If they're right, confirm them. If anything is wrong, don't confirm — raise a pay query instead and HR will pick it up."
            : "Both the person and HR confirm the current terms. If the terms change, both sides must confirm again. HR can't confirm their own record."}{" "}
          Confirmations are dated when they're made and can't be backdated.
        </p>
        {mode === "self" && payQueryHref && (
          <Link href={payQueryHref} className="self-start text-sm font-medium text-primary underline underline-offset-4">
            Query this pay
          </Link>
        )}
      </div>
      {!schemaReady && <p className="text-sm text-muted-foreground">Confirmations aren&apos;t available yet.</p>}
      {kinds.map((k) => {
        const showIndividual = mode === "self" && canIndividual && k.individual.state !== "confirmed" && k.individual.state !== "unable"
        const showHr = mode === "hr" && canHr && k.hr.state !== "confirmed"
        return (
          <section key={k.kind} className="flex flex-col gap-3 border-t border-border pt-3" aria-labelledby={`standing-${k.kind}`}>
            <h3 id={`standing-${k.kind}`} className="text-sm font-semibold text-foreground">{k.label}</h3>
            <ul className="flex flex-col gap-1 text-sm leading-relaxed text-foreground">
              {k.terms.map((t) => <li key={t}>{t}</li>)}
            </ul>
            <div className="flex flex-col gap-3 sm:flex-row sm:gap-8">
              <SideStatus label={mode === "self" ? "You" : "Individual"} s={k.individual} />
              <SideStatus label="HR" s={k.hr} />
            </div>
            {schemaReady && showIndividual && <ConfirmForm barberId={barberId} k={k} side="individual" statement={statements[k.kind].individual} block={writeBlock} />}
            {schemaReady && showHr && <ConfirmForm barberId={barberId} k={k} side="hr" statement={statements[k.kind].hr} block={writeBlock} />}
          </section>
        )
      })}
    </Card>
  )
}
