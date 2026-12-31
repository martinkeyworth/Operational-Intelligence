import { Card } from "@/components/ui/card"
import { CadenceMinimumForm } from "@/components/social/cadence-minimum-form"
import { PLATFORM_NAME } from "@/lib/social/brands-shared"
import type { CadenceLine } from "@/lib/social/cadence-shared"
import type { CadenceSource } from "@/lib/social/store"

const STATE_TEXT: Record<CadenceLine["state"], string> = {
  met: "Satisfied",
  short: "Short",
  "no-minimum": "No minimum set",
  "no-account": "No account",
  "not-covered": "Week not fully covered by the intake",
}

export function CadenceTable({
  lines,
  source,
  canEdit,
  editBlock,
}: {
  lines: CadenceLine[]
  source: CadenceSource
  canEdit: boolean
  editBlock: string | null
}) {
  return (
    <Card id="cadence" className="scroll-mt-24 overflow-hidden">
      <div className="flex flex-col gap-1 border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold text-foreground">Required weekly cadence</h2>
        <p className="text-xs leading-relaxed text-muted-foreground text-pretty">
          {source === "table"
            ? "Minimums are held in the cadence table, seeded from the posting targets the app already scores (Marketing and Training KPIs). Mario owns them; owners can edit as oversight."
            : "Minimums shown are the posting targets the app already scores (Marketing and Training KPIs). They become editable here once the cadence table is created."}{" "}
          A blank minimum is never a shortfall.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th scope="col" className="px-5 py-2 font-medium">Brand</th>
              <th scope="col" className="px-3 py-2 font-medium">Platform</th>
              <th scope="col" className="px-3 py-2 font-medium">Content type</th>
              <th scope="col" className="px-3 py-2 font-medium">Weekly minimum</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Actual</th>
              <th scope="col" className="px-5 py-2 font-medium">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {lines.map((l) => (
              <tr key={`${l.row.brand}:${l.row.contentType}`}>
                <td className="px-5 py-2 text-foreground">{l.brandLabel}</td>
                <td className="px-3 py-2 text-muted-foreground">{PLATFORM_NAME[l.row.platform]}</td>
                <td className="px-3 py-2 text-foreground">{l.typeLabel}</td>
                <td className="px-3 py-2">
                  {canEdit ? (
                    <CadenceMinimumForm
                      brand={l.row.brand}
                      contentType={l.row.contentType}
                      value={l.row.weeklyMinimum}
                      label={`${l.brandLabel} ${l.typeLabel}`}
                      disabledReason={editBlock}
                    />
                  ) : (
                    <span className="tabular-nums text-foreground">{l.row.weeklyMinimum ?? "Not set"}</span>
                  )}
                  {l.row.seededFrom && <span className="mt-0.5 block font-mono text-xs text-muted-foreground">{`from ${l.row.seededFrom}`}</span>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-foreground">{l.actual ?? "—"}</td>
                <td className="px-5 py-2">
                  <span className={l.state === "short" ? "font-medium text-destructive" : l.state === "met" ? "font-medium text-foreground" : "text-muted-foreground"}>
                    {STATE_TEXT[l.state]}
                    {l.state === "met" && ` (${l.actual} of ${l.row.weeklyMinimum})`}
                    {l.state === "short" && ` (${l.actual ?? 0} of ${l.row.weeklyMinimum})`}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
