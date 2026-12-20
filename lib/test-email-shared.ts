import { timingSafeEqual } from "node:crypto"

// /api/test-email gate. Fails closed: no CRON_SECRET configured = 503, missing
// or wrong secret = 401, and in both cases nothing is sent.

function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function testEmailAuth(
  secret: string | undefined,
  providedParam: string | null,
  authHeader: string | null,
): { ok: true } | { ok: false; status: 401 | 503; error: string } {
  if (!secret) return { ok: false, status: 503, error: "Test email is disabled (CRON_SECRET not set)" }
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null
  if ((providedParam && same(providedParam, secret)) || (bearer && same(bearer, secret))) return { ok: true }
  return { ok: false, status: 401, error: "Unauthorized" }
}

export async function handleTestEmail(
  url: string,
  authHeader: string | null,
  deps: { secret: string | undefined; send: (to: string) => Promise<{ ok: boolean; error?: string }> },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { searchParams } = new URL(url)
  const auth = testEmailAuth(deps.secret, searchParams.get("secret"), authHeader)
  if (!auth.ok) return { status: auth.status, body: { error: auth.error } }
  const to = searchParams.get("to") || ""
  if (!to) return { status: 400, body: { error: "No recipient. Pass ?to=you@example.com" } }
  const res = await deps.send(to)
  return { status: 200, body: { ...res, to } }
}
