import { Card } from "@/components/ui/card"
import { AlertTriangle, Lock } from "lucide-react"

/** Shown inside the admin shell when a non-HR admin opens a payslip screen. */
export function HrOnlyNotice() {
  return (
    <div className="px-5 py-8 md:px-8">
      <Card role="alert" className="flex max-w-xl flex-col gap-2 p-5">
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-muted-foreground" aria-hidden />
          <h1 className="text-base font-semibold">Payslips are HR only</h1>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Only HR (the owners and the HR lead) can view, import or edit payslips. Ask HR if you need something on a
          payslip.
        </p>
      </Card>
    </div>
  )
}

/** Explains why saving is switched off (migration not applied, or a preview deployment). */
export function PayslipSchemaBanner({ ready, writeBlock }: { ready: boolean; writeBlock: string | null }) {
  if (!writeBlock) return null
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="flex flex-col gap-1">
        <p className="font-medium">{ready ? "Read-only on this deployment" : "Migration not yet applied"}</p>
        <p className="leading-relaxed">{writeBlock}</p>
        <p className="leading-relaxed">
          You can still check a file — previewing an import validates it without saving anything.
        </p>
      </div>
    </div>
  )
}
