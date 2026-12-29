import { Card } from "@/components/ui/card"
import { fmtGBP, fmtWeekLong, type Rag } from "@/lib/format"
import { displayedRtbDifference } from "@/lib/rtb-target-shared"
import { Armchair, TrendingUp } from "lucide-react"

type CapacityKpis = {
  activeBarbers: number
  rtbBarbers: number
  chairCapacity: number
  utilisationPct: number
  utilisationRag: Rag
  vacantChairs: number
  rtbPerBarber: number
  rtbExpected: number
  rtbActual: number
  rtbAttainmentPct: number
  rtbRag: Rag
  rtbReported: boolean
}

export function CapacityCard({
  week,
  kpis,
}: {
  week: string
  kpis: CapacityKpis
}) {
  // From the displayed (rounded) figures, so the shortfall always equals the
  // arithmetic of what is shown (e.g. £1,055 − £1,500 = −£445, not −£446).
  const rtbShortfall = -displayedRtbDifference(kpis.rtbActual, kpis.rtbExpected)

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Chair utilisation */}
      <Card className="p-5">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex items-center gap-2">
            <Armchair className="h-4 w-4 text-muted-foreground" />
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Chairs staffed
              </h2>
              <p className="text-xs text-muted-foreground">
                Active barbers vs chair capacity. Not time utilisation — that is (booked + Time Reservations) ÷ available, from Booksy.
              </p>
            </div>
          </div>
          
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <p className="text-xs text-muted-foreground">In chairs</p>
            <p className="text-2xl font-semibold tabular-nums text-foreground">
              {kpis.activeBarbers}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Capacity</p>
            <p className="text-2xl font-semibold tabular-nums text-foreground">
              {kpis.chairCapacity}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Vacant</p>
            <p
              className={
                "text-2xl font-semibold tabular-nums " +
                (kpis.vacantChairs > 0 ? "text-rag-red" : "text-rag-green")
              }
            >
              {kpis.vacantChairs}
            </p>
          </div>
        </div>

        <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={
              "h-full rounded-full " +
              (kpis.utilisationRag === "green" ? "bg-rag-green" : "bg-rag-red")
            }
            style={{ width: `${Math.min(100, kpis.utilisationPct)}%` }}
          />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {kpis.utilisationPct.toFixed(0)}% of chairs staffed
        </p>

        {kpis.vacantChairs > 0 && (
          <p className="mt-3 rounded-md border border-rag-red/30 bg-rag-red/5 px-3 py-2 text-xs text-rag-red">
            {kpis.vacantChairs} of {kpis.chairCapacity} chairs
            empty. A capacity action has been raised.
          </p>
        )}
      </Card>

      {/* Revenue To Business */}
      <Card className="p-5">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Revenue To Business
              </h2>
              <p className="text-xs text-muted-foreground">
                {fmtGBP(kpis.rtbPerBarber)}/barber/week · W/E{" "}
                {fmtWeekLong(week)}
              </p>
            </div>
          </div>
          
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <p className="text-xs text-muted-foreground">Returned</p>
            <p className="text-xl font-semibold tabular-nums text-foreground">
              {kpis.rtbReported ? fmtGBP(kpis.rtbActual) : "—"}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Expected</p>
            <p className="text-xl font-semibold tabular-nums text-foreground">
              {fmtGBP(kpis.rtbExpected)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">
              {rtbShortfall > 0 ? "Shortfall" : "Surplus"}
            </p>
            <p
              className={
                "text-xl font-semibold tabular-nums " +
                (rtbShortfall > 0 ? "text-rag-red" : "text-rag-green")
              }
            >
              {kpis.rtbReported
                ? `${rtbShortfall > 0 ? "-" : "+"}${fmtGBP(
                    Math.abs(rtbShortfall),
                  )}`
                : "—"}
            </p>
          </div>
        </div>

        <p className="mt-3 text-xs text-muted-foreground">
          Expected = {kpis.rtbBarbers} barbers × {fmtGBP(kpis.rtbPerBarber)}
        </p>

        {kpis.rtbReported && kpis.rtbActual < kpis.rtbExpected && (
          <p className="mt-3 rounded-md border border-rag-red/30 bg-rag-red/5 px-3 py-2 text-xs text-rag-red">
            Below the {fmtGBP(kpis.rtbPerBarber)}/barber assumption — an RTB
            action has been raised.
          </p>
        )}
      </Card>
    </div>
  )
}
