import "server-only"
import { generateObject, generateText } from "ai"
import { guardAi } from "@/lib/ai/mode-shared"

// The only module allowed to import AI SDK generation functions (enforced by
// tests/ai-disabled.test.ts). Each wrapper throws AiDisabledError unless
// AI_PROVIDER=gateway, so callers fall back to deterministic output.
export const guardedGenerateText = guardAi(generateText)
export const guardedGenerateObject = guardAi(generateObject)
