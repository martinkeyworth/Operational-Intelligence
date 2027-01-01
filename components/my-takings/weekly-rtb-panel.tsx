"use client"

import { useActionState } from "react"
import { AlertTriangle, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { AttestationField } from "@/components/attestation-field"
import { attestMyWeek, saveWeeklyRent, type WeekActionState } from "@/app/my-takings/actions"
import { fmtGBP } from "@/lib/format"
import type { Reconciliation } from "@/lib/takings-week-shared"
import type { VarianceLine } from "@/lib/takings-variance-shared"
import { VarianceLinesEditor } from "@/components/my-takings/variance-lines-editor"

const gbp = (n: number) => fmtGBP(n, { decimals: true })
const initial: WeekActionState = { ok: false }

export function WeeklyRtbPanel(props: {
  barberId: number
  weekEnding: string
  cashRent: number | null
  cardRent: number | null
  rentEdited: boolean
  reconciliation: Reconciliation
  attestation: { state: string; reason?: string; attestedAt?: string; attestedByName?: string }
  canEdit: boolean
  /** Set when attestation isn't on offer (locked week or nothing entered); the form is replaced by this reason. */
  attestBlock?: string | null
  lockedReason?: string
  writesBlocked?: string
  varianceLines: VarianceLine[]
  varianceReady: boolean
}) {
  const [saveState, saveAction, saving] = useActionState(saveWeeklyRent, initial)
  const [attState, attAction, attesting] = useActionState(attestMyWeek, initial)
  const r = props.reconciliation
  const editable = props.canEdit && !props.writesBlocked && props.cashRent != null

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4" aria-labelledby="rtb-heading">
      <div className="flex flex-col gap-1">
        <h2 id="rtb-heading" className="text-sm font-semibold text-foreground">
          Payment to the business (RTB)
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          RTB is the business share of your cash + card takings, paid as cash RTB and card RTB. RTB due this week is{" "}
          <span className="font-medium tabular-nums text-foreground">{gbp(r.expectedRtb.total)}</span>{" "}
          (suggested {gbp(r.expectedRtb.cashRent)} cash / {gbp(r.expectedRtb.cardRent)} card).
        </p>
      </div>

      {props.cashRent == null ? (
        <p className="text-sm text-muted-foreground">Enter your daily takings for this week first.</p>
      ) : (
        <form action={saveAction} className="flex flex-col gap-3">
          <input type="hidden" name="barberId" value={props.barberId} />
          <input type="hidden" name="weekEnding" value={props.weekEnding} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cashRent">Cash RTB (£)</Label>
              <Input
                id="cashRent"
                name="cashRent"
                inputMode="decimal"
                required
                disabled={!editable}
                defaultValue={props.cashRent.toFixed(2)}
                pattern="^\d+(\.\d{1,2})?$"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cardRent">Card RTB (£)</Label>
              <Input
                id="cardRent"
                name="cardRent"
                inputMode="decimal"
                required
                disabled={!editable}
                defaultValue={(props.cardRent ?? 0).toFixed(2)}
                pattern="^\d+(\.\d{1,2})?$"
              />
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              Total RTB <span className="font-medium tabular-nums text-foreground">{gbp(r.rtbTotal)}</span>
              {props.rentEdited ? " · edited by you" : " · from your daily takings"}
            </p>
            <Button type="submit" variant="outline" disabled={!editable || saving} className="w-full sm:w-auto">
              {saving ? "Saving…" : "Save RTB"}
            </Button>
          </div>
          {props.lockedReason ? <p className="text-xs text-muted-foreground">{props.lockedReason}</p> : null}
          {props.writesBlocked ? <p className="text-xs text-muted-foreground">{props.writesBlocked}</p> : null}
          {saveState.error ? (
            <p role="alert" className="text-sm text-destructive">
              {saveState.error}
            </p>
          ) : saveState.message ? (
            <p role="status" className="text-sm text-muted-foreground">
              {saveState.message}
            </p>
          ) : null}
        </form>
      )}

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-foreground">Reconciliation</h3>
        <ul className="flex flex-col gap-1 text-sm">
          {r.lines.map((l) => {
            const off = Math.round(l.unexplained * 100) !== 0
            const explained = Math.round(l.explained * 100) !== 0
            return (
              <li key={l.key} className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between">
                <span className="flex items-center gap-2 text-foreground">
                  {off ? (
                    <AlertTriangle className="size-4 text-destructive" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
                  )}
                  {l.label}
                </span>
                <span className={`tabular-nums ${off ? "text-destructive" : "text-muted-foreground"}`}>
                  {gbp(l.actual)} / {gbp(l.expected)}
                  {Math.round(l.variance * 100) !== 0 ? ` (variance ${l.variance > 0 ? "+" : ""}${gbp(l.variance)})` : ""}
                  {explained ? ` · explained ${gbp(l.explained)}` : ""}
                  {explained && off ? ` · unexplained ${l.unexplained > 0 ? "+" : ""}${gbp(l.unexplained)}` : ""}
                </span>
              </li>
            )
          })}
        </ul>
      </div>

      {props.cashRent != null && props.varianceReady ? (
        <VarianceLinesEditor
          key={props.varianceLines.map((l) => `${l.id}`).join(",")}
          barberId={props.barberId}
          weekEnding={props.weekEnding}
          differencePence={r.rtbExplanation.differencePence}
          saved={props.varianceLines}
          editable={editable}
          blockedReason={props.lockedReason ?? props.writesBlocked}
        />
      ) : null}

      <div className="flex flex-col gap-2 border-t border-border pt-4">
        <h3 className="text-sm font-semibold text-foreground">Your attestation</h3>
        {props.attestBlock && props.attestation.state !== "valid" ? (
          <p role="status" className="text-sm text-muted-foreground">
            {props.attestBlock}
          </p>
        ) : props.attestation.state === "valid" ? (
          <p className="text-sm text-muted-foreground">
            Attested by {props.attestation.attestedByName}
            {props.attestation.attestedAt ? ` on ${new Date(props.attestation.attestedAt).toLocaleString("en-GB")}` : ""}.
          </p>
        ) : (
          <form action={attAction} className="flex flex-col gap-3">
            <input type="hidden" name="barberId" value={props.barberId} />
            <input type="hidden" name="weekEnding" value={props.weekEnding} />
            {props.attestation.state === "stale" || props.attestation.state === "invalidated" ? (
              <p className="text-sm text-destructive">
                Your earlier attestation no longer covers these figures. Check them and attest again.
                {props.attestation.reason ? ` ${props.attestation.reason}` : ""}
              </p>
            ) : null}
            {!r.ok ? (
              <p role="alert" className="text-sm text-destructive">
                This week doesn&apos;t reconcile, so it can&apos;t be attested until the variances above are cleared.
                {r.rtbExplanation.remainderPence !== 0
                  ? " If you took money off legitimately, explain the difference above and save it."
                  : ""}
              </p>
            ) : null}
            <AttestationField disabled={!r.ok || !!props.writesBlocked} />
            <Button type="submit" disabled={!r.ok || attesting || !!props.writesBlocked} className="w-full sm:w-auto sm:self-start">
              {attesting ? "Attesting…" : "Attest my week"}
            </Button>
            {attState.error ? (
              <p role="alert" className="text-sm text-destructive">
                {attState.error}
              </p>
            ) : attState.message ? (
              <p role="status" className="text-sm text-muted-foreground">
                {attState.message}
              </p>
            ) : null}
          </form>
        )}
      </div>
    </section>
  )
}
