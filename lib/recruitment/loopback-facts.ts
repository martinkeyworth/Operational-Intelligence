import "server-only"
import type { FactInput } from "@/lib/muse/fact-pack-shared"
import { pipelineFactInputs } from "@/lib/muse/pipeline-facts-shared"
import { barberUtilisationFactInputs, utilisationFactInputs } from "@/lib/muse/utilisation-facts-shared"
import { deriveActions, weekCommencing, weeklyLoopback } from "@/lib/recruitment/loopback-shared"
import { liveLoopbackInput } from "@/lib/recruitment/loopback-live-shared"
import { loadLivePipelineRows } from "@/lib/recruitment/loopback-store"
import { BOOKSY_SITES } from "@/lib/rota/booksy-rota-shared"
import {
  BOOKSY_SNAPSHOT_LABEL,
  BOOKSY_SNAPSHOT_SOURCE_DATE,
  BOOKSY_SNAPSHOT_WEEK,
  SNAPSHOT_SITES,
  allBarberUtilisation,
  personRef,
  snapshotNextWeekUtilisation,
  snapshotSiteUtilisation,
} from "@/lib/rota/booksy-snapshot-21dec-shared"

/** Read-only: live pipeline rows + the 21 Dec Booksy snapshot, as Muse fact inputs. */
export async function loadLoopbackFactInputs(today: string): Promise<FactInput[]> {
  const live = liveLoopbackInput(await loadLivePipelineRows())
  const actions = deriveActions(live.candidates, live.events)
  const report = weeklyLoopback({ ...live, actions, weekCommencing: weekCommencing(today), today })
  const src = { real: true, reason: "", source: BOOKSY_SNAPSHOT_LABEL, sourceDate: BOOKSY_SNAPSHOT_SOURCE_DATE } as const
  const siteName = (id: number) => BOOKSY_SITES.find((s) => s.siteId === id)?.siteName ?? `Site ${id}`
  const approxNotes = Object.fromEntries(
    SNAPSHOT_SITES.filter((s) => s.nextWeek.bookedApprox).map((s) => [s.siteId, `approx: ${s.nextWeek.approxNote}`]),
  )
  return [
    ...pipelineFactInputs(report, { available: true, previewSeed: false, reason: "" }),
    ...utilisationFactInputs(SNAPSHOT_SITES.map(snapshotSiteUtilisation), src),
    ...utilisationFactInputs(SNAPSHOT_SITES.map(snapshotNextWeekUtilisation), src, { keySuffix: ".next-week", notes: approxNotes }),
    ...barberUtilisationFactInputs(
      allBarberUtilisation(),
      {
        weekCommencing: BOOKSY_SNAPSHOT_WEEK,
        siteName,
        refFor: (r) => personRef(SNAPSHOT_SITES.find((s) => s.siteId === r.siteId)!, r.ref),
      },
      src,
    ),
  ]
}
