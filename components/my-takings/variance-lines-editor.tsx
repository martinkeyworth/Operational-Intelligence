"use client"

import { useActionState, useMemo, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { saveVarianceLines, type WeekActionState } from "@/app/my-takings/actions"
import {
  MAX_VARIANCE_LINES,
  MAX_VARIANCE_NOTE,
  VARIANCE_REASONS,
  VARIANCE_REASON_LABEL,
  formatPence,
  parsePoundsToPence,
  type VarianceLine,
} from "@/lib/takings-variance-shared"

type Draft = { key: string; id: number | null; amount: string; reason: string; note: string }

const initial: WeekActionState = { ok: false }
let seq = 0
const newKey = () => `d${++seq}`

const toDraft = (l: VarianceLine): Draft => ({
  key: l.id != null ? `v${l.id}` : newKey(),
  id: l.id,
  amount: formatPence(l.amountPence).replace(/^£/, "").replace(/,/g, ""),
  reason: l.reason,
  note: l.note ?? "",
})

/**
 * The barber explains why their entered RTB differs from the RTB due. Totals are
 * worked out in whole pence; the server re-validates and recomputes everything.
 */
export function VarianceLinesEditor(props: {
  barberId: number
  weekEnding: string
  /** RTB due − entered RTB, in pence (positive = entered less than due). */
  differencePence: number
  saved: VarianceLine[]
  editable: boolean
  blockedReason?: string
}) {
  const [drafts, setDrafts] = useState<Draft[]>(() => props.saved.map(toDraft))
  const [state, action, saving] = useActionState(saveVarianceLines, initial)

  const explained = useMemo(
    () => drafts.reduce((s, d) => s + (parsePoundsToPence(d.amount) ?? 0), 0),
    [drafts],
  )
  const remainder = props.differencePence - explained
  const savedExplained = props.saved.reduce((s, l) => s + l.amountPence, 0)
  const unsaved =
    JSON.stringify(drafts.map((d) => [d.id, d.amount, d.reason, d.note.trim()])) !==
    JSON.stringify(props.saved.map(toDraft).map((d) => [d.id, d.amount, d.reason, d.note.trim()]))

  if (props.differencePence === 0 && props.saved.length === 0 && drafts.length === 0) return null

  const update = (key: string, patch: Partial<Draft>) =>
    setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)))
  const payload = JSON.stringify(drafts.map((d) => ({ id: d.id, amount: d.amount, reason: d.reason, note: d.note })))

  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4" aria-labelledby="variance-heading">
      <div className="flex flex-col gap-1">
        <h3 id="variance-heading" className="text-sm font-semibold text-foreground">
          Explain the difference
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Your RTB is {formatPence(Math.abs(props.differencePence))}{" "}
          {props.differencePence > 0 ? "less than" : props.differencePence < 0 ? "more than" : "the same as"} the RTB due.
          If you legitimately took money off (for example a no-show), add a line for each amount and say why. You can only
          attest once every penny of the difference is explained. &quot;Other&quot; needs a note.
        </p>
      </div>

      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="barberId" value={props.barberId} />
        <input type="hidden" name="weekEnding" value={props.weekEnding} />
        <input type="hidden" name="lines" value={payload} />

        {drafts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No explanations added yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {drafts.map((d, i) => {
              const idBase = `variance-${d.key}`
              const noteRequired = d.reason === "OTHER"
              return (
                <li key={d.key} className="flex flex-col gap-2 rounded-md border border-border p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[8rem_1fr_auto] sm:items-end">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`${idBase}-amount`}>Amount (£)</Label>
                      <Input
                        id={`${idBase}-amount`}
                        inputMode="decimal"
                        value={d.amount}
                        disabled={!props.editable}
                        onChange={(e) => update(d.key, { amount: e.target.value })}
                        pattern="^\d+(\.\d{1,2})?$"
                        aria-invalid={d.amount !== "" && parsePoundsToPence(d.amount) == null}
                        placeholder="15.00"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`${idBase}-reason`}>Reason</Label>
                      <select
                        id={`${idBase}-reason`}
                        value={d.reason}
                        disabled={!props.editable}
                        onChange={(e) => update(d.key, { reason: e.target.value })}
                        className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground disabled:opacity-50"
                      >
                        <option value="">Choose a reason</option>
                        {VARIANCE_REASONS.map((code) => (
                          <option key={code} value={code}>
                            {VARIANCE_REASON_LABEL[code]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={!props.editable}
                      onClick={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}
                      className="justify-start sm:justify-center"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      <span>Remove</span>
                      <span className="sr-only"> variance line {i + 1}</span>
                    </Button>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`${idBase}-note`}>Note{noteRequired ? " (required for Other)" : " (optional)"}</Label>
                    <Input
                      id={`${idBase}-note`}
                      value={d.note}
                      maxLength={MAX_VARIANCE_NOTE}
                      disabled={!props.editable}
                      required={noteRequired}
                      aria-invalid={noteRequired && d.note.trim() === ""}
                      onChange={(e) => update(d.key, { note: e.target.value })}
                      placeholder={noteRequired ? "Explain the difference" : "e.g. client name or time"}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        <dl className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-3">
          <div className="flex justify-between gap-2 sm:flex-col sm:justify-start">
            <dt className="text-muted-foreground">Difference to explain</dt>
            <dd className="tabular-nums text-foreground">{formatPence(props.differencePence)}</dd>
          </div>
          <div className="flex justify-between gap-2 sm:flex-col sm:justify-start">
            <dt className="text-muted-foreground">Explained</dt>
            <dd className="tabular-nums text-foreground">{formatPence(explained)}</dd>
          </div>
          <div className="flex justify-between gap-2 sm:flex-col sm:justify-start">
            <dt className="text-muted-foreground">Unexplained remainder</dt>
            <dd className={`tabular-nums font-medium ${remainder === 0 ? "text-foreground" : "text-destructive"}`}>
              {formatPence(remainder)}
            </dd>
          </div>
        </dl>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="outline"
            disabled={!props.editable || drafts.length >= MAX_VARIANCE_LINES}
            onClick={() =>
              setDrafts((ds) => [
                ...ds,
                {
                  key: newKey(),
                  id: null,
                  amount: remainder > 0 ? formatPence(remainder).replace(/^£/, "").replace(/,/g, "") : "",
                  reason: "",
                  note: "",
                },
              ])
            }
            className="w-full sm:w-auto"
          >
            <Plus className="size-4" aria-hidden="true" />
            Add variance line
          </Button>
          <Button type="submit" disabled={!props.editable || saving || !unsaved} className="w-full sm:w-auto">
            {saving ? "Saving…" : "Save explanations"}
          </Button>
        </div>

        {unsaved ? (
          <p className="text-xs text-muted-foreground">
            Unsaved changes. Saved explanations total {formatPence(savedExplained)}; attestation uses the saved lines.
          </p>
        ) : null}
        {props.blockedReason ? <p className="text-xs text-muted-foreground">{props.blockedReason}</p> : null}
        {state.error ? (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        ) : state.message ? (
          <p role="status" className="text-sm text-muted-foreground">
            {state.message}
          </p>
        ) : null}
      </form>
    </section>
  )
}
