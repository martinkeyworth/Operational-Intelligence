"use client"

import { useActionState, useState } from "react"
import Link from "next/link"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { hrDismissBreachFlag, hrRecordContract, type ContractActionState } from "@/app/people/contract-actions"
import {
  FIELD_LABEL,
  FREQUENCIES,
  FREQUENCY_LABEL,
  REGISTER_STATE_LABEL,
  fmtPence,
  registerState,
  type ContractRecord,
} from "@/lib/contracts/contract-register-shared"
import type { BreachFlag } from "@/lib/contracts/contract-register"

const NOT_RECORDED = "Not recorded yet"
const selectCls =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

function termValue(c: ContractRecord, k: keyof ContractRecord): string | null {
  const v = c[k]
  if (v == null || v === "") return null
  if (k === "splitPercent") return `${v}%`
  if (k === "fixedAmountPence") return fmtPence(Number(v))
  if (k === "paymentFrequency") return FREQUENCY_LABEL[v as keyof typeof FREQUENCY_LABEL]
  if (k === "paymentDueDays" || k === "graceDays" || k === "noticePeriodDays") return `${v} day${v === 1 ? "" : "s"}`
  return String(v)
}

export function ContractCard({
  barberId,
  name,
  contract,
  historyCount,
  gaps,
  openActions,
  flags,
  ready,
  writeBlock,
}: {
  barberId: number
  name: string
  contract: ContractRecord | null
  historyCount: number
  gaps: string[]
  openActions: { id: number; title: string; dueDate: string | null }[]
  flags: BreachFlag[]
  ready: boolean
  writeBlock: string | null
}) {
  const [editing, setEditing] = useState(false)
  const [result, action, pending] = useActionState<ContractActionState, FormData>(hrRecordContract, null)
  const state = registerState(contract)
  const openFlags = flags.filter((f) => f.status === "open")

  return (
    <Card id="contract" className="flex scroll-mt-24 flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-foreground">Contract</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            HR only. Updated by Muse from Google Drive or by HR. Every change is audit-logged. Terms are never guessed.
          </p>
        </div>
        <span
          className={
            state === "on-file"
              ? "rounded-md bg-secondary px-2 py-1 text-xs font-medium text-secondary-foreground"
              : "rounded-md bg-destructive/10 px-2 py-1 text-xs font-medium text-destructive"
          }
        >
          {REGISTER_STATE_LABEL[state]}
        </span>
      </div>

      {!ready ? (
        <p className="text-sm text-muted-foreground">The contract register switches on once its update is applied.</p>
      ) : (
        <>
          {contract ? (
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted-foreground">{FIELD_LABEL.contractType}</dt>
                <dd className="text-sm text-foreground">{contract.contractType ?? NOT_RECORDED}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted-foreground">{FIELD_LABEL.contractDate}</dt>
                <dd className="text-sm text-foreground">{contract.contractDate ?? NOT_RECORDED}</dd>
              </div>
              <div className="flex flex-col gap-0.5 sm:col-span-2">
                <dt className="text-xs text-muted-foreground">{FIELD_LABEL.driveUrl}</dt>
                <dd className="text-sm">
                  {contract.driveUrl ? (
                    <a href={contract.driveUrl} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
                      Open in Google Drive
                    </a>
                  ) : (
                    <span className="font-medium text-destructive">{NOT_RECORDED}</span>
                  )}
                </dd>
              </div>
              {(["splitPercent", "fixedAmountPence", "paymentFrequency", "paymentDueDays", "graceDays", "noticePeriodDays", "lateInterestTerms"] as const).map((k) => {
                const v = termValue(contract, k)
                return (
                  <div key={k} className="flex flex-col gap-0.5">
                    <dt className="text-xs text-muted-foreground">{FIELD_LABEL[k]}</dt>
                    <dd className={v ? "text-sm text-foreground" : "text-sm text-muted-foreground"}>{v ?? NOT_RECORDED}</dd>
                  </div>
                )
              })}
              <div className="flex flex-col gap-0.5 sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Source</dt>
                <dd className="text-sm text-foreground">
                  {contract.source} — recorded by {contract.recordedByName}, {contract.recordedAt.slice(0, 10)}
                  {historyCount > 1 ? ` (${historyCount} entries in history)` : ""}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">No contract entry yet for {name}.</p>
          )}

          {gaps.length > 0 && (
            <ul className="flex flex-col gap-1 text-sm text-destructive">
              {gaps.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          )}

          {openActions.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-medium text-foreground">Open HR actions</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {openActions.map((a) => (
                  <li key={a.id}>
                    <Link href="/governance" className="text-primary underline underline-offset-4">
                      #{a.id} {a.title}
                    </Link>
                    {a.dueDate ? <span className="text-muted-foreground"> — due {a.dueDate}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {openFlags.map((f) => (
            <FlagReview key={f.id} flag={f} writeBlock={writeBlock} />
          ))}

          {writeBlock ? (
            <p className="text-sm text-muted-foreground">{writeBlock}</p>
          ) : editing ? (
            <form action={action} className="flex flex-col gap-3">
              <input type="hidden" name="barberId" value={barberId} />
              <p className="text-xs text-muted-foreground">Blank boxes clear that field. Only record what the signed contract says.</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="ct-status">{FIELD_LABEL.status}</Label>
                  <select id="ct-status" name="status" defaultValue={contract?.status ?? "missing"} className={selectCls}>
                    <option value="on-file">On file</option>
                    <option value="missing">Missing</option>
                  </select>
                </div>
                <Field k="contractType" defaultValue={contract?.contractType} />
                <Field k="contractDate" type="date" defaultValue={contract?.contractDate} />
                <Field k="driveUrl" type="url" defaultValue={contract?.driveUrl} placeholder="https://drive.google.com/…" />
                <Field k="splitPercent" inputMode="decimal" defaultValue={contract?.splitPercent} />
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="ct-fixedAmount">{FIELD_LABEL.fixedAmountPence} (£)</Label>
                  <Input
                    id="ct-fixedAmount"
                    name="fixedAmount"
                    inputMode="decimal"
                    defaultValue={contract?.fixedAmountPence != null ? (contract.fixedAmountPence / 100).toFixed(2) : ""}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="ct-paymentFrequency">{FIELD_LABEL.paymentFrequency}</Label>
                  <select id="ct-paymentFrequency" name="paymentFrequency" defaultValue={contract?.paymentFrequency ?? ""} className={selectCls}>
                    <option value="">{NOT_RECORDED}</option>
                    {FREQUENCIES.map((f) => (
                      <option key={f} value={f}>
                        {FREQUENCY_LABEL[f]}
                      </option>
                    ))}
                  </select>
                </div>
                <Field k="paymentDueDays" inputMode="numeric" defaultValue={contract?.paymentDueDays} />
                <Field k="graceDays" inputMode="numeric" defaultValue={contract?.graceDays} />
                <Field k="noticePeriodDays" inputMode="numeric" defaultValue={contract?.noticePeriodDays} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ct-lateInterestTerms">{FIELD_LABEL.lateInterestTerms}</Label>
                <Textarea id="ct-lateInterestTerms" name="lateInterestTerms" defaultValue={contract?.lateInterestTerms ?? ""} rows={2} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ct-note">{FIELD_LABEL.note}</Label>
                <Textarea id="ct-note" name="note" defaultValue={contract?.note ?? ""} rows={2} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ct-reason">Where this came from (required)</Label>
                <Input id="ct-reason" name="reason" required minLength={3} maxLength={260} placeholder="e.g. Signed copy in Drive, checked by Luke" />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button type="submit" disabled={pending} className="w-full sm:w-auto">
                  {pending ? "Saving…" : "Save contract entry"}
                </Button>
                <Button type="button" variant="outline" onClick={() => setEditing(false)} className="w-full sm:w-auto">
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <Button type="button" variant="outline" onClick={() => setEditing(true)} className="w-full sm:w-auto">
              {contract ? "Update contract entry" : "Record contract"}
            </Button>
          )}
          {result && (
            <p role="status" className={result.ok ? "text-sm text-foreground" : "text-sm text-destructive"}>
              {result.ok ? result.message : result.error}
            </p>
          )}
        </>
      )}
    </Card>
  )
}

function Field({
  k,
  type = "text",
  defaultValue,
  placeholder,
  inputMode,
}: {
  k: "contractType" | "contractDate" | "driveUrl" | "splitPercent" | "paymentDueDays" | "graceDays" | "noticePeriodDays"
  type?: string
  defaultValue?: string | number | null
  placeholder?: string
  inputMode?: "decimal" | "numeric"
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`ct-${k}`}>{FIELD_LABEL[k]}</Label>
      <Input id={`ct-${k}`} name={k} type={type} inputMode={inputMode} defaultValue={defaultValue ?? ""} placeholder={placeholder} autoComplete="off" />
    </div>
  )
}

function FlagReview({ flag, writeBlock }: { flag: BreachFlag; writeBlock: string | null }) {
  const [result, action, pending] = useActionState<ContractActionState, FormData>(hrDismissBreachFlag, null)
  return (
    <div className="flex flex-col gap-2 rounded-md border border-destructive/40 p-3">
      <h3 className="text-sm font-semibold text-destructive">Potential breach — not confirmed</h3>
      <p className="text-sm leading-relaxed text-foreground">{flag.evidence.reason}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Period ending</th>
              {flag.evidence.basis === "percentage" && <th className="py-1 pr-3 font-medium">Confirmed takings</th>}
              <th className="py-1 pr-3 font-medium">Due</th>
              <th className="py-1 pr-3 font-medium">Received</th>
              <th className="py-1 font-medium">Running total</th>
            </tr>
          </thead>
          <tbody>
            {(flag.evidence.rows ?? []).map((r) => (
              <tr key={r.periodEnd} className="border-t border-border">
                <td className="py-1 pr-3">{r.periodEnd}</td>
                {flag.evidence.basis === "percentage" && (
                  <td className="py-1 pr-3">{r.takingsPence == null ? "Not confirmed" : fmtPence(r.takingsPence)}</td>
                )}
                <td className="py-1 pr-3">{r.expectedPence == null ? (r.gapReason ?? "Insufficient data") : fmtPence(r.expectedPence)}</td>
                <td className="py-1 pr-3">{r.receivedPence == null ? "—" : fmtPence(r.receivedPence)}</td>
                <td className="py-1">
                  {r.status === "insufficient-data"
                    ? "Not assessed"
                    : r.outstandingBeyondTerms && r.runningPence != null
                      ? fmtPence(r.runningPence)
                      : "Not yet past terms"}
                </td>
              </tr>
            ))}
            {(flag.evidence.weeks ?? []).map((w) => (
              <tr key={w.weekEnding} className="border-t border-border">
                <td className="py-1 pr-3">{w.weekEnding}</td>
                {flag.evidence.basis === "percentage" && <td className="py-1 pr-3">—</td>}
                <td className="py-1 pr-3">{fmtPence(w.expectedPence)}</td>
                <td className="py-1 pr-3">{fmtPence(w.receivedPence)}</td>
                <td className="py-1">{w.outstandingBeyondTerms ? fmtPence(w.runningPence) : "Not yet past terms"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Only the two-step breach confirmation on this record can create a breach. HR action #{flag.actionId ?? "—"}.
      </p>
      {!writeBlock && (
        <form action={action} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <input type="hidden" name="flagId" value={flag.id} />
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor={`flag-note-${flag.id}`}>Not a breach — why?</Label>
            <Input id={`flag-note-${flag.id}`} name="note" required minLength={5} maxLength={500} />
          </div>
          <Button type="submit" variant="outline" disabled={pending} className="w-full sm:w-auto">
            Dismiss flag
          </Button>
        </form>
      )}
      {result && (
        <p role="status" className={result.ok ? "text-sm text-foreground" : "text-sm text-destructive"}>
          {result.ok ? result.message : result.error}
        </p>
      )}
    </div>
  )
}
