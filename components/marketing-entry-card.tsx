"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Check, Loader2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { saveManyKpiValues } from "@/app/data-entry/kpi-actions"
import type { Rag } from "@/lib/format"

export type MarketingEntryKpi = {
  code: string
  name: string
  unit: string
  help: string
  value: number | null
  green: number
  amber: number
  direction: "higher_better" | "lower_better"
  noAmber?: boolean
}

function previewRag(k: MarketingEntryKpi, n: number): Rag {
  if (k.noAmber) {
    return k.direction === "higher_better"
      ? n >= k.green
        ? "green"
        : "red"
      : n <= k.green
        ? "green"
        : "red"
  }
  if (k.direction === "higher_better") {
    if (n >= k.green) return "green"
    if (n >= k.amber) return "amber"
    return "red"
  }
  if (n <= k.green) return "green"
  if (n <= k.amber) return "amber"
  return "red"
}

function targetLabel(k: MarketingEntryKpi): string {
  if (k.noAmber) return `Green ≥ ${k.green} ${k.unit} · below is red (no amber)`
  return k.direction === "higher_better"
    ? `Target ≥ ${k.green} ${k.unit} · minimum ${k.amber}`
    : `Target ≤ ${k.green} ${k.unit} · maximum ${k.amber}`
}

/**
 * Per-site social & reviews entry with a SINGLE "Save all" button. Site
 * managers enter their own site's platform posts + Google/booking ratings here;
 * every value is held together and saved in one tap (previously each row had
 * its own Save, so entries were routinely typed but never saved).
 */
export function MarketingEntryCard({
  week,
  siteId,
  kpis,
}: {
  week: string
  siteId: number
  kpis: MarketingEntryKpi[]
}) {
  const router = useRouter()
  const [values, setValues] = useState<Record<string, string>>(() => {
    const seed: Record<string, string> = {}
    for (const k of kpis) seed[k.code] = k.value === null ? "" : String(k.value)
    return seed
  })
  const [pending, setPending] = useState(false)
  const [saved, setSaved] = useState(false)

  const filledCount = useMemo(
    () => kpis.filter((k) => values[k.code]?.trim() !== "").length,
    [kpis, values],
  )

  async function onSaveAll() {
    setPending(true)
    setSaved(false)
    try {
      await saveManyKpiValues({
        week,
        siteId,
        values: kpis.map((k) => ({ code: k.code, value: values[k.code] ?? "" })),
      })
      setSaved(true)
      router.refresh()
      setTimeout(() => setSaved(false), 2000)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {kpis.map((kpi) => {
        const raw = values[kpi.code] ?? ""
        const num = raw.trim() === "" ? null : Number(raw)
        const rag = num === null || Number.isNaN(num) ? null : previewRag(kpi, num)
        return (
          <div
            key={kpi.code}
            className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                
                <p className="text-sm font-medium text-foreground">{kpi.name}</p>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground text-pretty">
                {kpi.help}
              </p>
              <p className="mt-1 text-[11px] font-medium text-muted-foreground">
                {targetLabel(kpi)}
              </p>
            </div>

            <Input
              type="number"
              step="any"
              inputMode="decimal"
              value={raw}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, [kpi.code]: e.target.value }))
              }
              placeholder="—"
              aria-label={`${kpi.name} value`}
              className="h-11 w-full text-base sm:w-28"
            />
          </div>
        )
      })}

      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3">
        <p className="text-xs text-muted-foreground">
          {filledCount} of {kpis.length} filled — saved together in one tap.
        </p>
        <Button
          type="button"
          onClick={onSaveAll}
          disabled={pending}
          className="h-11 min-w-[120px]"
        >
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : saved ? (
            <>
              <Check className="mr-1 h-4 w-4" />
              Saved
            </>
          ) : (
            "Save all"
          )}
        </Button>
      </div>
    </div>
  )
}
