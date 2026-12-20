/**
 * AI provider switch. The default is "none": no model or gateway call is
 * reachable, so no cost can be incurred. Muse (external) does the analysis and
 * submits it through the signed intake instead. Only AI_PROVIDER=gateway turns
 * generation back on, and nothing in this repo sets it.
 */

export type AiMode = "none" | "gateway"

export function aiMode(env: Record<string, string | undefined> = process.env): AiMode {
  return env.AI_PROVIDER?.trim().toLowerCase() === "gateway" ? "gateway" : "none"
}

export const aiEnabled = (env?: Record<string, string | undefined>) => aiMode(env) === "gateway"

export class AiDisabledError extends Error {
  constructor() {
    super("AI generation is disabled.")
    this.name = "AiDisabledError"
  }
}

/** Wraps an AI SDK function so it throws before doing anything unless AI is enabled. */
export function guardAi<F extends (...args: never[]) => Promise<unknown>>(fn: F, mode: () => AiMode = () => aiMode()): F {
  return (async (...args: Parameters<F>) => {
    if (mode() !== "gateway") throw new AiDisabledError()
    return fn(...args)
  }) as F
}
