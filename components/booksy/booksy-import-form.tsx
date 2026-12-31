"use client"

import { useActionState, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { booksyImportAction, type BooksyImportState } from "@/app/booksy-import/actions"
import { BOOKSY_IMPORT_LABEL, formatMinutes, penceToPounds } from "@/lib/booksy/import-shared"
import { computeUtilisation } from "@/lib/utilisation"
import { ukDate as ukDateLong } from "@/lib/people/registration-shared"

export function BooksyImportForm({ sites }: { sites: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState<BooksyImportState, FormData>(booksyImportAction, { ok: true })
  const formRef = useRef<HTMLFormElement>(null)
  const p = state.preview

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-5 rounded-lg border border-border bg-card p-4">
      <div className="grid gap-4 md:grid-cols-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="booksy-site">Site</Label>
          <select
            id="booksy-site"
            name="siteId"
            required
            defaultValue={p?.siteId ?? ""}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
          >
            <option value="" disabled>
              Choose a site
            </option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="booksy-appointments">Appointments by staff member (.xlsx)</Label>
          <Input id="booksy-appointments" name="appointments" type="file" accept=".xlsx" required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="booksy-occupancy">Staff Occupancy (.xlsx, optional)</Label>
          <Input id="booksy-occupancy" name="occupancy" type="file" accept=".xlsx" />
        </div>
      </div>

      {state.error && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground">
          {state.error}
        </p>
      )}
      {state.message && (
        <p role="status" className="rounded-md border border-border bg-muted p-3 text-sm text-foreground">
          {state.message}
        </p>
      )}

      {p && (
        <div className="flex flex-col gap-3">
          <div className="text-sm leading-relaxed text-foreground">
            <p className="font-medium">{p.businessName ?? "Business name not in file"}</p>
            {p.businessAddress && <p className="text-muted-foreground">{p.businessAddress}</p>}
            <p className="text-muted-foreground">
              Period {ukDateLong(p.periodFrom)} to {ukDateLong(p.periodTo)} · week ending {ukDateLong(p.weekEnding)}
            </p>
            {p.locked && <p className="mt-1 font-medium">This week is locked. It can be checked but not imported.</p>}
            {!p.locked && p.confirmed && (
              <p className="mt-1 font-medium">The site manager has confirmed this week. It can be checked but not imported.</p>
            )}
          </div>
          {p.warnings.length > 0 && (
            <ul className="list-disc pl-5 text-sm text-muted-foreground">
              {p.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <caption className="pb-2 text-left text-xs text-muted-foreground">{BOOKSY_IMPORT_LABEL}</caption>
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Booksy staff</th>
                  <th className="py-2 pr-3 font-medium">App record</th>
                  <th className="py-2 pr-3 font-medium">Takings (Completed)</th>
                  <th className="py-2 pr-3 font-medium">Completed / Cancelled / No-show</th>
                  <th className="py-2 pr-3 font-medium">Visit Time</th>
                  <th className="py-2 pr-3 font-medium">Working Hours</th>
                  <th className="py-2 pr-3 font-medium">Occupancy %</th>
                  <th className="py-2 font-medium">Utilisation</th>
                </tr>
              </thead>
              <tbody>
                {p.lines.map((l) => {
                  const u =
                    l.workingMinutes !== null
                      ? computeUtilisation({ availableMinutes: l.workingMinutes, bookedMinutes: l.visitMinutes, reservationMinutes: null })
                      : null
                  return (
                    <tr key={l.staffName} className="border-t border-border align-top">
                      <td className="py-2 pr-3 text-foreground">{l.staffName}</td>
                      <td className="py-2 pr-3 text-muted-foreground">
                        {l.barberId ? p.barberNames[l.barberId] : "Not matched — saved by Booksy name"}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-foreground">
                        {penceToPounds(l.completedServiceValuePence + l.completedAddonsPence)}
                        {l.completedAddonsPence > 0 && (
                          <span className="block text-xs text-muted-foreground">
                            incl. add-ons {penceToPounds(l.completedAddonsPence)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-muted-foreground">
                        {l.completedCount} / {l.cancelledCount} / {l.noShowCount}
                      </td>
                      <td className="py-2 pr-3">
                        <Label htmlFor={`v-${l.staffName}`} className="sr-only">
                          Visit Time for {l.staffName}
                        </Label>
                        <Input
                          id={`v-${l.staffName}`}
                          name={`occ_visit::${l.staffName}`}
                          defaultValue={l.visitMinutes === null ? "" : formatMinutes(l.visitMinutes)}
                          placeholder="e.g. 24h 30m"
                          className="h-8 w-28"
                        />
                      </td>
                      <td className="py-2 pr-3">
                        <Label htmlFor={`w-${l.staffName}`} className="sr-only">
                          Working Hours for {l.staffName}
                        </Label>
                        <Input
                          id={`w-${l.staffName}`}
                          name={`occ_work::${l.staffName}`}
                          defaultValue={l.workingMinutes === null ? "" : formatMinutes(l.workingMinutes)}
                          placeholder="e.g. 40h"
                          className="h-8 w-28"
                        />
                      </td>
                      <td className="py-2 pr-3">
                        <Label htmlFor={`o-${l.staffName}`} className="sr-only">
                          Staff Occupancy percent for {l.staffName}
                        </Label>
                        <Input
                          id={`o-${l.staffName}`}
                          name={`occ_pct::${l.staffName}`}
                          defaultValue={l.occupancyPercent === null ? "" : String(l.occupancyPercent)}
                          placeholder="e.g. 72.5"
                          inputMode="decimal"
                          className="h-8 w-20"
                        />
                      </td>
                      <td className="py-2 tabular-nums text-muted-foreground">
                        {l.occupancyPercent !== null
                          ? `${l.occupancyPercent}% (Booksy occupancy)`
                          : u?.utilisationPct != null
                            ? `${u.utilisationPct}% (booked only)`
                            : "Not given"}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted-foreground">
            {p.rowsInFile} appointment rows in the file.
            {p.outOfWeek.length === 0 && " All are inside this week."}
          </p>
          {p.outOfWeek.length > 0 && (
            <div className="text-sm leading-relaxed">
              <p className="font-medium text-foreground">
                Not in this week ({p.outOfWeek.length}) — Booksy&apos;s week runs to Sunday, the app week ends Saturday
              </p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {p.outOfWeek.map((r, i) => (
                  <li key={`${r.bookingId ?? i}-${r.date}`}>
                    {r.staffName}, {ukDateLong(r.date)}
                    {r.time ? ` ${r.time}` : ""}
                    {r.service ? `, ${r.service}` : ""} — {r.status}, {penceToPounds(r.serviceValuePence + r.addonsPence)} → kept
                    for week ending {ukDateLong(r.weekEnding)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" name="intent" value="check" variant="outline" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Working…" : p ? "Check again" : "Check file"}
        </Button>
        {p && !p.confirmed && !p.locked && (
          <Button type="submit" name="intent" value="save" disabled={pending} className="w-full sm:w-auto">
            Import as unconfirmed
          </Button>
        )}
      </div>
    </form>
  )
}
