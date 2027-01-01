"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Flag, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { confirmSiteWeekWithExceptions } from "@/app/actions/confirm-with-exceptions"
import {
  AMOUNT_REQUIRED,
  EXCEPTION_LABEL,
  EXCEPTION_TYPES,
  OVERRIDE_ATTESTATION_TEXT,
  OVERRIDE_ATTESTATION_VERSION,
  type ExceptionType,
} from "@/lib/confirm-exceptions-shared"
import { fmtWeekLong } from "@/lib/format"

type Row = { type: ExceptionType; amount: string; note: string }

/**
 * COO-only. Rendered only when the server has decided the viewer may override
 * this site's week; the server action re-checks and refuses anyone else.
 */
export function ConfirmWithExceptionsDialog({
  siteId,
  siteName,
  week,
  figuresLabel,
}: {
  siteId: number
  siteName: string
  week: string
  /** e.g. "£297.00" — the week's total as entered, shown for the attestation. */
  figuresLabel: string
}) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rows, setRows] = useState<Row[]>([{ type: "RTB_NOT_RECEIVED", amount: "", note: "" }])
  const router = useRouter()

  const update = (i: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)))

  async function action(formData: FormData) {
    setPending(true)
    setError(null)
    try {
      const res = await confirmSiteWeekWithExceptions(formData)
      if (!res.ok) {
        setError(res.error)
        return
      }
      setOpen(false)
      router.refresh()
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" className="h-8 gap-1.5 border-destructive text-destructive hover:text-destructive" />}>
        <Flag className="h-3.5 w-3.5" />
        Confirm with exceptions
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form action={action}>
          <input type="hidden" name="siteId" value={siteId} />
          <input type="hidden" name="weekEnding" value={week} />
          <input type="hidden" name="attestationVersion" value={OVERRIDE_ATTESTATION_VERSION} />
          <input
            type="hidden"
            name="exceptions"
            value={JSON.stringify(rows.map((r) => ({ type: r.type, amount: r.amount, note: r.note })))}
          />
          <DialogHeader>
            <DialogTitle>Confirm with exceptions</DialogTitle>
            <DialogDescription>
              COO override for {siteName}, week ending {fmtWeekLong(week)}. Figures as entered: {figuresLabel}. This does not say money has been collected;
              record what is outstanding below. The week carries a red flag until the site manager confirms it themselves.
            </DialogDescription>
            <p className="text-sm leading-relaxed text-foreground">
              You are confirming this week with the exceptions listed below. You are not confirming the takings are complete and correct.
            </p>
          </DialogHeader>

          <div className="grid gap-3 border-b py-4">
            <h4 className="text-sm font-medium">Exceptions</h4>
            {rows.map((r, i) => (
              <div key={i} className="grid gap-2 rounded-md border p-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label htmlFor={`ex-type-${i}`}>Type</Label>
                    <select
                      id={`ex-type-${i}`}
                      value={r.type}
                      onChange={(e) => update(i, { type: e.target.value as ExceptionType })}
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {EXCEPTION_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {EXCEPTION_LABEL[t]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`ex-amount-${i}`}>Amount outstanding (£){AMOUNT_REQUIRED.has(r.type) ? "" : " (optional)"}</Label>
                    <Input
                      id={`ex-amount-${i}`}
                      inputMode="decimal"
                      placeholder="119.00"
                      value={r.amount}
                      onChange={(e) => update(i, { amount: e.target.value })}
                      required={AMOUNT_REQUIRED.has(r.type)}
                    />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`ex-note-${i}`}>Detail</Label>
                  <Input id={`ex-note-${i}`} value={r.note} onChange={(e) => update(i, { note: e.target.value })} placeholder="What is outstanding, and from whom" />
                </div>
                {rows.length > 1 && (
                  <Button type="button" variant="ghost" size="sm" className="h-7 w-fit gap-1 px-2 text-xs" onClick={() => setRows((p) => p.filter((_, idx) => idx !== i))}>
                    <Trash2 className="h-3 w-3" />
                    Remove
                  </Button>
                )}
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="h-8 w-fit gap-1.5" onClick={() => setRows((p) => [...p, { type: "OTHER", amount: "", note: "" }])}>
              <Plus className="h-3.5 w-3.5" />
              Add another exception
            </Button>
          </div>

          <div className="grid gap-3 py-4">
            <div className="grid gap-1.5">
              <Label htmlFor="override-note">Note</Label>
              <Textarea id="override-note" name="note" rows={3} placeholder="Why the COO is confirming in place of the site manager" />
            </div>
            <label className="flex items-start gap-2 text-sm leading-relaxed">
              <input type="checkbox" name="socialAttested" className="mt-1 h-4 w-4 shrink-0" />
              <span>I can attest that this week&apos;s social activity was recorded. Leave unticked if not; it is then recorded as an exception.</span>
            </label>
            <label className="flex items-start gap-2 rounded-md border p-3 text-sm leading-relaxed">
              <input type="checkbox" name="attested" required className="mt-1 h-4 w-4 shrink-0" />
              <span>{OVERRIDE_ATTESTATION_TEXT}</span>
            </label>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="sticky bottom-0 -mx-4 -mb-4 border-t bg-popover px-4 py-3">
            <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Confirm with exceptions"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
