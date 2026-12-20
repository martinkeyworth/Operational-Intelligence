import "server-only"
import { guardedGenerateObject as generateObject } from "@/lib/ai/gateway"
import { aiEnabled } from "@/lib/ai/mode-shared"
import { packForModel, type FactPack } from "@/lib/muse/fact-pack-shared"
import {
  fallbackNarrative,
  narrativeSchema,
  validateNarrative,
  type Narrative,
  type NarrativeKind,
} from "@/lib/muse/narrative-shared"
import { MUSE_SYSTEM_PROMPT, PROMPT_VERSION, museTaskPrompt } from "@/lib/muse/prompts-shared"
import { newCorrelationId } from "@/lib/muse/sanitize-shared"

export const DEFAULT_MUSE_MODEL = "anthropic/claude-sonnet-5.5"
export const museModel = () => process.env.MUSE_MODEL?.trim() || DEFAULT_MUSE_MODEL
const TIMEOUT_MS = Number(process.env.MUSE_TIMEOUT_MS) || 45_000
const HORIZON_DAYS = 60

export type MuseResult = {
  kind: NarrativeKind
  mode: "muse" | "fallback"
  /** Internal reason code only; never provider text. */
  fallbackReason: "disabled" | "unavailable" | "validation" | null
  narrative: Narrative
  modelId: string | null
  promptVersion: string
  factPackVersion: string
  factPackHash: string
  correlationId: string
}

export async function generateMuseNarrative(input: {
  pack: FactPack
  kind: NarrativeKind
  owners: string[]
  todayISO: string
}): Promise<MuseResult> {
  const correlationId = newCorrelationId()
  const base = {
    kind: input.kind,
    promptVersion: PROMPT_VERSION,
    factPackVersion: input.pack.version,
    factPackHash: input.pack.hash,
    correlationId,
  }
  const fallback = (reason: MuseResult["fallbackReason"]): MuseResult => ({
    ...base,
    mode: "fallback",
    fallbackReason: reason,
    narrative: fallbackNarrative(input.pack, input.kind),
    modelId: null,
  })

  if (process.env.MUSE_DISABLED === "1" || !aiEnabled()) return fallback("disabled")

  const modelId = museModel()
  try {
    const { object } = await generateObject({
      model: modelId,
      schema: narrativeSchema,
      system: MUSE_SYSTEM_PROMPT,
      prompt: museTaskPrompt({
        kind: input.kind,
        todayISO: input.todayISO,
        horizonDays: HORIZON_DAYS,
        owners: input.owners,
        packJson: JSON.stringify(packForModel(input.pack)),
      }),
      temperature: 0.1,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const errors = validateNarrative(object, {
      pack: input.pack,
      owners: input.owners,
      todayISO: input.todayISO,
      maxHorizonDays: HORIZON_DAYS,
    })
    if (errors.length > 0) {
      console.error(`[muse] ${correlationId} validation rejected ${input.kind} narrative: ${errors.length} issue(s)`, errors.slice(0, 5).map((e) => `${e.path}:${e.code}`))
      return fallback("validation")
    }
    return { ...base, mode: "muse", fallbackReason: null, narrative: object, modelId }
  } catch (err) {
    console.error(`[muse] ${correlationId} ${input.kind} generation failed`, err instanceof Error ? err.name : "unknown")
    return fallback("unavailable")
  }
}
