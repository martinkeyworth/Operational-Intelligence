"use client"

import { useActionState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { hrRecordReceipt, hrReverseReceipt, type ContractActionState } from "@/app/people/contract-actions"
import type { ReceiptRow } from "@/lib/contracts/arrangements"

const fmt = (p: number) => `£${(p / 100).toFixed(2)}`
const METHOD_LABEL: Record<string, string> = { "bank-transfer": "Bank transfer", cash: "Cash", card: "Card", other: "Other" }

export function ContractReceipts({
  barberId,
  basisLabel,
  receipts,
  ready,
  writeBlock,
}: {
  barberId: number
  basisLabel: string
  receipts: ReceiptRow[]
  ready: boolean
  writeBlock: string | null
}) {
  const [result, action, pending] = useActionState<ContractActionState, FormData>(hrRecordReceipt, null)
  const live = receipts.filter((r) => r.reversesId == null)

  return (
    <Card id="contract-receipts" className="flex scroll-mt-24 flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-foreground">Payments received under the contract</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {basisLabel} Payments recorded here are compared with what was due on the weekly check. Records can be
          reversed but never deleted.
        </p>
      </div>

      {!ready ? (
        <p className="text-sm text-muted-foreground">Payment recording isn&apos;t switched on yet.</p>
      ) : (
        <>
          {live.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 font-medium">For period ending</th>
                    <th className="py-1 pr-3 font-medium">Received</th>
                    <th className="py-1 pr-3 font-medium">Amount</th>
                    <th className="py-1 pr-3 font-medium">How</th>
                    <th className="py-1 font-medium">Recorded by</th>
                  </tr>
                </thead>
                <tbody>
                  {live.map((r) => (
                    <tr key={r.id} className="border-t border-border align-top">
                      <td className="py-1.5 pr-3">{r.periodEnd}</td>
                      <td className="py-1.5 pr-3">{r.receivedOn}</td>
                      <td className={r.reversed ? "py-1.5 pr-3 line-through" : "py-1.5 pr-3"}>{fmt(r.amountPence)}</td>
                      <td className="py-1.5 pr-3">{METHOD_LABEL[r.method] ?? r.method}</td>
                      <td className="py-1.5">
                        <div className="flex flex-col gap-1">
                          <span>{r.recordedByName}</span>
                          {r.reversed ? (
                            <span className="text-xs text-muted-foreground">Reversed</span>
                          ) : (
                            !writeBlock && <ReverseForm barberId={barberId} receiptId={r.id} />
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {writeBlock ? (
            <p className="text-sm text-muted-foreground">{writeBlock}</p>
          ) : (
            <form action={action} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="barberId" value={barberId} />
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rc-period">For the period ending</Label>
                <Input id="rc-period" name="periodEnd" type="date" required />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rc-received">Date received</Label>
                <Input id="rc-received" name="receivedOn" type="date" required />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rc-amount">Amount (£)</Label>
                <Input id="rc-amount" name="amount" inputMode="decimal" placeholder="450.00" required />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rc-method">How it was paid</Label>
                <select
                  id="rc-method"
                  name="method"
                  required
                  defaultValue=""
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                >
                  <option value="" disabled>
                    Choose
                  </option>
                  {Object.entries(METHOD_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <Label htmlFor="rc-note">Note (optional)</Label>
                <Input id="rc-note" name="note" maxLength={500} />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" disabled={pending} className="w-full sm:w-auto">
                  Record payment
                </Button>
              </div>
            </form>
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

function ReverseForm({ barberId, receiptId }: { barberId: number; receiptId: number }) {
  const [result, action, pending] = useActionState<ContractActionState, FormData>(hrReverseReceipt, null)
  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="barberId" value={barberId} />
      <input type="hidden" name="receiptId" value={receiptId} />
      <Label htmlFor={`rv-${receiptId}`} className="sr-only">
        Reason for reversing
      </Label>
      <Input id={`rv-${receiptId}`} name="reason" placeholder="Why reverse?" minLength={5} maxLength={500} required className="h-8 text-xs" />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        Reverse
      </Button>
      {result && !result.ok && <span className="text-xs text-destructive">{result.error}</span>}
    </form>
  )
}
