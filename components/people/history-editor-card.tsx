"use client"

import { useActionState, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { recordHistoryEntry, type HistoryFormState } from "@/app/people/[id]/history-actions"
import {
  ATTR_LABEL,
  BASIS_LABEL,
  EMPLOYMENT_VALUES,
  EVIDENCE_BASES,
  HISTORY_ATTRS,
  NONE,
  ROLE_VALUES,
  describeValue,
  recordedLater,
  type HistoryAttr,
  type HistoryRow,
} from "@/lib/people/history-editor-shared"

const fmtDate = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/London",
  })

const selectClass =
  "h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

export function HistoryEditorCard({
  barberId,
  rows,
  names,
  siteChoices,
  managerChoices,
  canEdit,
  selfRecord,
  writeLock,
  today,
}: {
  barberId: number
  rows: HistoryRow[]
  names: { sites: Record<number, string>; users: Record<string, string> }
  siteChoices: { id: number; name: string }[]
  managerChoices: { id: string; name: string }[]
  canEdit: boolean
  selfRecord: boolean
  writeLock: string | null
  today: string
}) {
  const [state, action, pending] = useActionState<HistoryFormState, FormData>(recordHistoryEntry, { ok: false })
  const [attr, setAttr] = useState<HistoryAttr>("role")
  const byAttr = HISTORY_ATTRS.map((a) => ({ attr: a, rows: rows.filter((r) => r.attr === a) })).filter((g) => g.rows.length)

  return (
    <section id="history" aria-labelledby="history-h" className="scroll-mt-24 flex flex-col gap-3">
      <h2 id="history-h" className="text-sm font-semibold text-foreground">
        Record history
      </h2>
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <p className="text-xs leading-relaxed text-muted-foreground">
          For past facts only (earlier roles, sites, managers, hours, employment periods). Every entry keeps the date it was
          recorded and its evidence basis. Nothing here can overwrite an entry or change today&apos;s values.
        </p>

        {canEdit && selfRecord && (
          <p className="text-sm text-muted-foreground">This is your own record. Another HR lead needs to record its history.</p>
        )}

        {canEdit && !selfRecord && (
          <form action={action} className="flex flex-col gap-3">
            <input type="hidden" name="barberId" value={barberId} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="hist-attr">What changed</Label>
                <select
                  id="hist-attr"
                  name="attr"
                  value={attr}
                  onChange={(e) => setAttr(e.target.value as HistoryAttr)}
                  className={selectClass}
                >
                  {HISTORY_ATTRS.map((a) => (
                    <option key={a} value={a}>
                      {ATTR_LABEL[a]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="hist-value">Value from that date</Label>
                {attr === "weeklyHours" ? (
                  <Input id="hist-value" name="value" type="number" min={0.25} max={60} step={0.25} required className="h-11" />
                ) : (
                  <select key={attr} id="hist-value" name="value" required defaultValue="" className={selectClass}>
                    <option value="" disabled>
                      Choose…
                    </option>
                    {attr === "role" && ROLE_VALUES.map((r) => <option key={r} value={r}>{r}</option>)}
                    {attr === "employmentType" && (
                      <>
                        {EMPLOYMENT_VALUES.map((v) => (
                          <option key={v} value={v}>
                            {v === "employed" ? "Employed" : "Self-employed"}
                          </option>
                        ))}
                        <option value={NONE}>Ended / not evidenced</option>
                      </>
                    )}
                    {attr === "siteId" && siteChoices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    {attr === "managerId" && (
                      <>
                        {managerChoices.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                        <option value={NONE}>No manager</option>
                      </>
                    )}
                  </select>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="hist-from">Took effect on</Label>
                <Input id="hist-from" name="effectiveFrom" type="date" required max={today} className="h-11" />
                <label className="flex min-h-11 items-center gap-2 text-sm text-foreground">
                  <input type="checkbox" name="dateEvidenced" className="size-4 accent-primary" />
                  The exact date is evidenced
                </label>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="hist-basis">Evidence basis</Label>
                <select id="hist-basis" name="basis" required defaultValue="" className={selectClass}>
                  <option value="" disabled>
                    Choose…
                  </option>
                  {EVIDENCE_BASES.map((b) => (
                    <option key={b} value={b}>
                      {BASIS_LABEL[b]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="hist-evidence">Evidence</Label>
              <Input
                id="hist-evidence"
                name="evidence"
                required
                minLength={3}
                maxLength={500}
                placeholder="e.g. Martin, 23 Dec 2026 · payslip tax week 19, paid 12 Aug 2022"
                className="h-11"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="hist-reason">Reason for recording</Label>
              <Textarea id="hist-reason" name="reason" required minLength={5} maxLength={500} rows={2} />
            </div>
            {writeLock && <p className="text-xs leading-relaxed text-muted-foreground">{writeLock}</p>}
            {state.error && (
              <p role="alert" className="text-sm text-destructive">
                {state.error}
              </p>
            )}
            {state.ok && state.message && (
              <p role="status" className="text-sm text-foreground">
                {state.message}
              </p>
            )}
            <Button type="submit" disabled={pending || Boolean(writeLock)} className="min-h-11 w-full sm:w-auto sm:self-start">
              {pending ? "Saving…" : "Record historical entry"}
            </Button>
          </form>
        )}

        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <h3 className="text-xs font-semibold text-muted-foreground">Recorded history (oldest first)</h3>
          {byAttr.length === 0 ? (
            <p className="text-sm text-muted-foreground">No history recorded yet.</p>
          ) : (
            byAttr.map((g) => (
              <div key={g.attr} className="flex flex-col gap-1">
                <h4 className="text-sm font-medium text-foreground">{ATTR_LABEL[g.attr]}</h4>
                <ol className="flex flex-col divide-y divide-border">
                  {g.rows.map((r) => (
                    <li key={r.id} className="flex flex-col gap-0.5 py-2">
                      <span className="text-sm text-foreground">
                        {describeValue(r.attr, r.value, names)} from {fmtDate(r.effectiveFrom)}
                        {!r.dateEvidenced && <span className="text-muted-foreground"> (date not evidenced)</span>}
                      </span>
                      <span className="text-xs leading-relaxed text-muted-foreground">
                        {recordedLater(r) ? "Historical, recorded" : "Recorded"} {fmtDate(r.recordedAt)} by {r.actorName}
                        {r.evidence ? ` · ${r.evidence}` : ""}
                        {r.reason ? ` · ${r.reason}` : ""}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  )
}
