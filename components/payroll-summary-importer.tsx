"use client"

import { useState } from "react"
import { CheckCircle2, Download, FileSpreadsheet, Loader2 } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  commitPayrollSummary,
  previewPayrollSummary,
  type SummaryCommitResult,
  type SummaryPreview,
} from "@/app/admin/payslips/import-summary/actions"
import {
  MONEY_COLUMNS,
  SUMMARY_STATUSES,
  buildSummaryReportCsv,
  fmtPounds,
  periodLabel,
  type MoneyColumn,
  type SummaryStatus,
} from "@/lib/payroll-summary-import-shared"

type Preview = Extract<SummaryPreview, { ok: true }>

const STATUS_LABEL: Record<SummaryStatus, string> = {
  create: "Will create",
  duplicate: "Duplicate (skipped)",
  unmatched: "Unmatched",
  error: "Error",
}
const STATUS_VARIANT: Record<SummaryStatus, "default" | "secondary" | "outline" | "destructive"> = {
  create: "default",
  duplicate: "secondary",
  unmatched: "outline",
  error: "destructive",
}
const MONEY_LABEL: Record<MoneyColumn, string> = {
  gross_pay: "Gross",
  income_tax: "Income tax",
  employee_nic: "Employee NIC",
  employer_nic: "Employer NIC",
  net_pay: "Net",
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export function PayrollSummaryImporter({ writeBlock }: { writeBlock: string | null }) {
  const [file, setFile] = useState<File | null>(null)
  const [csvText, setCsvText] = useState("")
  const [overrides, setOverrides] = useState<Record<string, number | null>>({})
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [result, setResult] = useState<SummaryCommitResult | null>(null)

  async function check(nextOverrides = overrides) {
    setError(null)
    setResult(null)
    const text = file ? await file.text() : csvText
    if (!text) {
      setError("Choose the CSV file first.")
      return
    }
    setCsvText(text)
    setChecking(true)
    try {
      const res = await previewPayrollSummary({ csvText: text, overrides: nextOverrides })
      if (!res.ok) {
        setError(res.error)
        setPreview(null)
      } else setPreview(res)
    } catch {
      setError("Couldn't check the file. Try again.")
    } finally {
      setChecking(false)
    }
  }

  function resolve(key: string, value: string) {
    const next = { ...overrides }
    if (value === "") delete next[key]
    else next[key] = Number(value)
    setOverrides(next)
    void check(next)
  }

  async function commit() {
    if (!preview) return
    setCommitting(true)
    setError(null)
    try {
      const res = await commitPayrollSummary({ csvText, fileName: file?.name ?? "payroll-summary.csv", overrides })
      setResult(res)
      if (res.ok) await check()
    } catch {
      setResult({ ok: false, error: "Couldn't save the batch. Nothing was saved." })
    } finally {
      setCommitting(false)
    }
  }

  const c = preview?.classification
  const rec = preview?.reconciliation
  const blockedBy = writeBlock ?? preview?.writeBlock ?? null

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold text-foreground">1. Choose the CSV</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">Nothing is saved until you confirm in step 4.</p>
        </div>
        <div className="flex flex-col gap-1.5 md:max-w-md">
          <Label htmlFor="sum-csv" className="flex items-center gap-1.5">
            <FileSpreadsheet className="size-4" aria-hidden /> Payroll summary CSV
          </Label>
          <Input
            id="sum-csv"
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              setCsvText("")
              setOverrides({})
              setPreview(null)
              setResult(null)
            }}
          />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button onClick={() => check()} disabled={checking || (!file && !csvText)} className="w-full sm:w-auto">
            {checking && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {preview ? "Check again" : "Check file"}
          </Button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </Card>

      {preview && c && rec && (
        <>
          {c.fileErrors.length > 0 && (
            <Card role="alert" className="flex flex-col gap-2 border-destructive p-5">
              <h2 className="text-base font-semibold text-destructive">The file can&apos;t be imported</h2>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-foreground">
                {c.fileErrors.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="flex flex-col gap-4 p-5">
            <div className="flex flex-col gap-1">
              <h2 className="text-base font-semibold text-foreground">2. Resolve unmatched names</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Names are only matched when they clearly identify one existing person. Pick the right record for each
                name below, or leave it — unmatched rows are never committed and no one is created.
              </p>
            </div>
            {c.unmatched.length === 0 && !Object.keys(overrides).length ? (
              <p className="text-sm text-foreground">Every name matched an existing person.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {[
                  ...c.unmatched.map((u) => ({ key: u.key, name: u.name, rows: u.rows, note: u.note, candidates: u.candidates })),
                  ...Object.keys(overrides)
                    .filter((k) => !c.unmatched.some((u) => u.key === k))
                    .map((k) => {
                      const rows = c.rows.filter((r) => r.personName.trim().replace(/\s+/g, " ").toLowerCase() === k)
                      return { key: k, name: rows[0]?.personName ?? k, rows: rows.map((r) => r.index), note: preview.matches[k]?.note ?? "", candidates: [] as number[] }
                    }),
                ].map((u) => {
                  const cand = new Set(u.candidates)
                  const ordered = [...preview.people.filter((p) => cand.has(p.id)), ...preview.people.filter((p) => !cand.has(p.id))]
                  return (
                    <li key={u.key} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 md:flex-row md:items-center md:justify-between">
                      <div className="flex flex-col">
                        <span className="font-medium text-foreground">{u.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {`${u.rows.length} row${u.rows.length === 1 ? "" : "s"} (row ${u.rows.slice(0, 12).join(", ")}${u.rows.length > 12 ? "…" : ""}) · ${u.note}`}
                        </span>
                      </div>
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`r-${u.key}`} className="sr-only">{`Person record for ${u.name}`}</label>
                        <select
                          id={`r-${u.key}`}
                          value={overrides[u.key] != null ? String(overrides[u.key]) : ""}
                          onChange={(e) => resolve(u.key, e.target.value)}
                          disabled={checking || committing}
                          className="h-9 min-w-64 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                        >
                          <option value="">Leave unmatched</option>
                          {ordered.map((p) => (
                            <option key={p.id} value={p.id}>
                              {`${cand.has(p.id) ? "Possible: " : ""}${p.name}${p.site ? ` · ${p.site}` : ""}${p.active ? "" : " · inactive"}`}
                            </option>
                          ))}
                        </select>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>

          <Card className="flex flex-col gap-5 p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex flex-col gap-1">
                <h2 className="text-base font-semibold text-foreground">3. Review</h2>
                <p className="text-sm text-muted-foreground">{`${c.rows.length} rows in file`}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => download("payroll-summary-preview.csv", buildSummaryReportCsv(c))}
                className="w-full sm:w-auto"
              >
                <Download className="size-4" aria-hidden /> Download preview (CSV)
              </Button>
            </div>

            <div className="-mx-5 overflow-x-auto px-5">
              <table className="w-full min-w-[640px] text-sm">
                <caption className="sr-only">Counts and totals by status</caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 text-right font-medium">Rows</th>
                    {MONEY_COLUMNS.map((m) => (
                      <th key={m} className="py-2 pr-3 text-right font-medium">
                        {MONEY_LABEL[m]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {SUMMARY_STATUSES.map((s) => (
                    <tr key={s} className="border-b border-border last:border-0">
                      <td className="py-2 pr-3">
                        <Badge variant={STATUS_VARIANT[s]}>{STATUS_LABEL[s]}</Badge>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-foreground">{c.counts[s]}</td>
                      {MONEY_COLUMNS.map((m) => (
                        <td key={m} className="py-2 pr-3 text-right tabular-nums text-muted-foreground">
                          {s === "error" ? "—" : fmtPounds(c.totalsByStatus[s][m])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="-mx-5 overflow-x-auto px-5">
              <table className="w-full min-w-[920px] text-sm">
                <caption className="sr-only">Import preview, one row per pay period</caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Row</th>
                    <th className="py-2 pr-3 font-medium">Name in file</th>
                    <th className="py-2 pr-3 font-medium">Matched person</th>
                    <th className="py-2 pr-3 font-medium">Period</th>
                    <th className="py-2 pr-3 font-medium">Paid</th>
                    <th className="py-2 pr-3 text-right font-medium">Gross</th>
                    <th className="py-2 pr-3 text-right font-medium">Tax</th>
                    <th className="py-2 pr-3 text-right font-medium">Ee NIC</th>
                    <th className="py-2 pr-3 text-right font-medium">Er NIC</th>
                    <th className="py-2 pr-3 text-right font-medium">Net</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {c.rows.map((r) => (
                    <tr key={r.index} className="border-b border-border align-top last:border-0">
                      <td className="py-2 pr-3 tabular-nums text-muted-foreground">{r.index}</td>
                      <td className="py-2 pr-3 text-foreground">{r.personName || "—"}</td>
                      <td className="py-2 pr-3 text-foreground">
                        {r.personLabel ?? "—"}
                        {r.personLabel && r.matchNote && <p className="text-xs text-muted-foreground">{r.matchNote}</p>}
                      </td>
                      <td className="py-2 pr-3 text-foreground">{periodLabel(r)}</td>
                      <td className="py-2 pr-3 text-muted-foreground">{r.payDate ?? "—"}</td>
                      {MONEY_COLUMNS.map((m) => (
                        <td key={m} className="py-2 pr-3 text-right tabular-nums text-foreground">
                          {r.money ? fmtPounds(r.money[m]) : "—"}
                        </td>
                      ))}
                      <td className="py-2 pr-3">
                        <Badge variant={STATUS_VARIANT[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                      </td>
                      <td className="py-2 text-xs leading-relaxed">
                        {r.reasons.map((m) => (
                          <p key={m} className="text-foreground">
                            {m}
                          </p>
                        ))}
                        {r.warnings.map((m) => (
                          <p key={m} className="text-muted-foreground">{`Note: ${m}`}</p>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="flex flex-col gap-4 p-5">
            <div className="flex flex-col gap-1">
              <h2 className="text-base font-semibold text-foreground">4. Reconcile and confirm</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Basis: the rows flagged <strong className="font-medium text-foreground">Will create</strong> only. The file
                side re-adds the amounts as typed in the CSV; the commit side adds the period records to be saved. They
                must agree to the penny in every column.
              </p>
            </div>
            <div className="-mx-5 overflow-x-auto px-5">
              <table className="w-full min-w-[520px] text-sm">
                <caption className="sr-only">Batch reconciliation</caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Field</th>
                    <th className="py-2 pr-3 text-right font-medium">File</th>
                    <th className="py-2 pr-3 text-right font-medium">To commit</th>
                    <th className="py-2 text-right font-medium">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {MONEY_COLUMNS.map((m) => {
                    const d = rec.differences[m] ?? 0
                    return (
                      <tr key={m} className="border-b border-border last:border-0">
                        <td className="py-2 pr-3 text-foreground">{MONEY_LABEL[m]}</td>
                        <td className="py-2 pr-3 text-right tabular-nums text-foreground">{fmtPounds(rec.fileTotals[m])}</td>
                        <td className="py-2 pr-3 text-right tabular-nums text-foreground">{fmtPounds(rec.commitTotals[m])}</td>
                        <td className={`py-2 text-right tabular-nums ${d ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
                          {fmtPounds(d)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {!rec.ok && (
              <p role="alert" className="text-sm font-medium text-destructive">
                Totals don&apos;t reconcile — commit is blocked.
              </p>
            )}
            {blockedBy && <p className="text-sm font-medium text-foreground">{blockedBy}</p>}
            {result?.ok && (
              <p role="status" className="flex items-center gap-2 text-sm text-foreground">
                <CheckCircle2 className="size-4 text-primary" aria-hidden />
                {`Batch #${result.batchId} saved: ${result.created} created, ${result.duplicates} duplicate skipped, ${result.unmatched} unmatched and ${result.errors} error rows left out.`}
              </p>
            )}
            {result && !result.ok && (
              <div role="alert" className="flex flex-col gap-1 text-sm text-destructive">
                <p>{result.error}</p>
                {result.differences &&
                  Object.entries(result.differences).map(([k, v]) => (
                    <p key={k}>{`${MONEY_LABEL[k as MoneyColumn]}: ${fmtPounds(v as number)}`}</p>
                  ))}
              </div>
            )}
            <Button
              onClick={commit}
              disabled={!preview.canCommit || !!blockedBy || committing || checking || result?.ok === true}
              className="w-full sm:w-auto sm:self-start"
            >
              {committing && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {`Commit ${c.counts.create} period${c.counts.create === 1 ? "" : "s"}`}
            </Button>
          </Card>
        </>
      )}
    </div>
  )
}
