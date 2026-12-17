import { requireUser } from "@/lib/access"
import { canSeeFeedHealth, canSeeFeeds, visibleAreas } from "@/lib/feeds/access-shared"
import { HEALTH_LABEL } from "@/lib/feeds/freshness-shared"
import { loadFeedsOverview } from "@/lib/feeds/loader"
import { AREA_OWNERS, STATUS_LABEL, intakeSecretEnv } from "@/lib/feeds/registry-shared"
import { FeedsFrame, Section, StatusPill, fmtTime } from "@/components/feeds/frame"

export const metadata = { title: "Feed sources" }
export const dynamic = "force-dynamic"

export default async function FeedSourcesPage() {
  const user = await requireUser()
  const allowed = canSeeFeeds(user)
  const overview = allowed ? await loadFeedsOverview() : null
  const areas = new Set(visibleAreas(user))
  const all = canSeeFeedHealth(user)
  const feeds = (overview?.feeds ?? []).filter((s) => all || areas.has(s.feed.owner) || s.feed.alsoServes.some((a) => areas.has(a)))

  return (
    <FeedsFrame
      user={user}
      allowed={allowed}
      active="/feeds/sources"
      title="Feed sources"
      subtitle="Every source, who owns it, what it can honestly provide, and exactly what is needed to connect it. Credential values are never shown."
    >
      <Section title="Source and owner matrix">
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Source</th>
                <th scope="col" className="px-3 py-2 font-medium">Owner</th>
                <th scope="col" className="px-3 py-2 font-medium">Status</th>
                <th scope="col" className="px-3 py-2 font-medium">Health</th>
                <th scope="col" className="px-3 py-2 font-medium">Last data</th>
              </tr>
            </thead>
            <tbody>
              {feeds.map((s) => (
                <tr key={s.feed.id} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-left font-medium text-foreground">
                    <a href={`#${s.feed.id}`} className="hover:underline">{s.feed.label}</a>
                  </th>
                  <td className="px-3 py-2 text-foreground">{AREA_OWNERS[s.feed.owner].name}</td>
                  <td className="px-3 py-2 text-foreground">{STATUS_LABEL[s.feed.status]}</td>
                  <td className="px-3 py-2"><StatusPill status={s.health} label={HEALTH_LABEL[s.health]} /></td>
                  <td className="px-3 py-2 text-muted-foreground">{fmtTime(s.facts.lastAsOf)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {feeds.map((s) => (
        <section key={s.feed.id} id={s.feed.id} className="flex scroll-mt-24 flex-col gap-4 rounded-lg border border-border bg-card p-5 text-card-foreground">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold text-balance">{s.feed.label}</h2>
              <p className="text-sm text-muted-foreground">
                {STATUS_LABEL[s.feed.status]} · owner {AREA_OWNERS[s.feed.owner].name}
                {s.feed.alsoServes.length > 0 && ` · also used by ${s.feed.alsoServes.map((a) => AREA_OWNERS[a].name).join(", ")}`}
              </p>
            </div>
            <StatusPill status={s.health} label={HEALTH_LABEL[s.health]} />
          </div>
          <p className="max-w-3xl text-sm leading-relaxed text-foreground text-pretty">{s.feed.statusReason}</p>
          {s.lastRun?.error && <p className="text-sm text-destructive">Last run failed: {s.lastRun.error}</p>}

          {s.feed.kind === "external" && (
            <dl className="grid gap-4 text-sm md:grid-cols-2">
              <Facts label="What it gives us" items={[s.feed.need, s.feed.api]} />
              <Facts label="Auth and limits" items={[s.feed.auth, s.feed.rateLimit, `Account owner: ${s.feed.accountOwner}`]} />
              {s.feed.unavailable.length > 0 && (
                <Facts label="Not available from this source" items={s.feed.unavailable.map((u) => `${u.need}: ${u.reason}`)} />
              )}
              {s.feed.status !== "not-viable" && s.feed.status !== "manual" && (
                <div className="flex flex-col gap-2 md:col-span-2">
                  <dt className="font-medium text-foreground">Connect this feed</dt>
                  <dd className="flex flex-col gap-3">
                    {s.feed.envVars.length > 0 && (
                      <p className="leading-relaxed text-muted-foreground">
                        In-app adapter env vars:{" "}
                        {s.feed.envVars.map((v) => (
                          <code key={v} className="mr-1 rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">{v}</code>
                        ))}
                        {s.missing.length > 0 ? ` (missing: ${s.missing.join(", ")})` : " (all set)"}
                      </p>
                    )}
                    {s.feed.scopes.length > 0 && <p className="text-muted-foreground">Scopes: {s.feed.scopes.join(", ")}</p>}
                    {s.feed.prerequisites.length > 0 && <List items={s.feed.prerequisites} title="Prerequisites" />}
                    <List items={s.feed.setupSteps} title="Setup steps" ordered />
                    <p className="leading-relaxed text-muted-foreground">
                      External watcher alternative: {s.feed.watcher} It signs each POST to <code className="font-mono text-xs text-foreground">/api/feeds/intake</code> with{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">{intakeSecretEnv(s.feed.id)}</code>, which can only write {s.feed.label} metrics and cannot read anything.
                    </p>
                  </dd>
                </div>
              )}
            </dl>
          )}
        </section>
      ))}
    </FeedsFrame>
  )
}

function Facts({ label, items }: { label: string; items: string[] }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="font-medium text-foreground">{label}</dt>
      {items.map((i) => (
        <dd key={i} className="leading-relaxed text-muted-foreground">{i}</dd>
      ))}
    </div>
  )
}

function List({ items, title, ordered }: { items: string[]; title: string; ordered?: boolean }) {
  const Tag = ordered ? "ol" : "ul"
  return (
    <div className="flex flex-col gap-1">
      <p className="font-medium text-foreground">{title}</p>
      <Tag className={ordered ? "list-decimal pl-5 text-muted-foreground" : "list-disc pl-5 text-muted-foreground"}>
        {items.map((i) => (
          <li key={i} className="leading-relaxed">{i}</li>
        ))}
      </Tag>
    </div>
  )
}
