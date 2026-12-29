"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { updateMyDetails } from "@/app/team/hr-actions"

export type MyDetails = {
  phone: string | null
  homeAddress: string | null
  emergencyContactName: string | null
  emergencyContactPhone: string | null
}

export function MyDetailsCard({
  details,
  missing: missingFields,
  readOnly,
}: {
  details: MyDetails
  /** The person's required personal-detail gaps — same set as their record and the HR gaps panel. */
  missing: string[]
  readOnly?: boolean
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, startTransition] = useTransition()
  const missing = !details.phone || missingFields.length > 0

  function save(fd: FormData) {
    setError(null)
    startTransition(async () => {
      const res = await updateMyDetails(fd)
      if (res.ok) {
        setEditing(false)
        setSaved(true)
        router.refresh()
      } else setError(res.error)
    })
  }

  const rows: [string, string | null][] = [
    ["Phone", details.phone],
    ["Home address", details.homeAddress],
    ["Emergency contact", details.emergencyContactName],
    ["Emergency contact phone", details.emergencyContactPhone],
  ]

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-foreground">My details</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            HR is emailed whenever you change these.
          </p>
        </div>
        {!editing && !readOnly && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)} className="h-10 shrink-0">
            {missing ? "Add details" : "Edit"}
          </Button>
        )}
      </div>

      {missingFields.length > 0 && (
        <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-3">
          <p className="text-sm font-medium text-foreground">
            {missingFields.length} required {missingFields.length === 1 ? "detail" : "details"} still to supply
          </p>
          <ul className="flex flex-col gap-1">
            {missingFields.map((label) => (
              <li key={label} className="text-sm leading-relaxed text-muted-foreground">
                {label}
              </li>
            ))}
          </ul>
          {!readOnly && (
            <a href="/my-details" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
              Add them in My details
            </a>
          )}
        </div>
      )}

      {!editing ? (
        <dl className="flex flex-col gap-2">
          {rows.map(([label, value]) => (
            <div key={label} className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className={`text-sm ${value ? "text-foreground" : "text-muted-foreground"} whitespace-pre-line sm:text-right`}>
                {value || "Not given"}
              </dd>
            </div>
          ))}
          {saved && <p className="text-sm font-medium text-foreground">Saved. HR has been told.</p>}
        </dl>
      ) : (
        <form action={save} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="d-phone" className="text-xs text-muted-foreground">Phone</Label>
            <Input id="d-phone" name="phone" type="tel" autoComplete="tel" maxLength={30} defaultValue={details.phone ?? ""} className="h-11 text-base" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="d-address" className="text-xs text-muted-foreground">Home address</Label>
            <Textarea id="d-address" name="homeAddress" autoComplete="street-address" maxLength={300} rows={3} defaultValue={details.homeAddress ?? ""} className="text-base" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="d-ec-name" className="text-xs text-muted-foreground">Emergency contact name</Label>
              <Input id="d-ec-name" name="emergencyContactName" maxLength={100} defaultValue={details.emergencyContactName ?? ""} className="h-11 text-base" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="d-ec-phone" className="text-xs text-muted-foreground">Emergency contact phone</Label>
              <Input id="d-ec-phone" name="emergencyContactPhone" type="tel" maxLength={30} defaultValue={details.emergencyContactPhone ?? ""} className="h-11 text-base" />
            </div>
          </div>
          {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" disabled={pending} className="h-11 w-full sm:w-auto">
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Save"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)} className="h-11 w-full sm:w-auto">
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Card>
  )
}
