import type { CpdPreviewPerson } from "@/lib/cpd-chase-preview-shared"

export function CpdPreviewList({ people }: { people: CpdPreviewPerson[] }) {
  if (people.length === 0) {
    return <p className="text-sm leading-relaxed text-muted-foreground">Nobody is due a chase at the next run.</p>
  }
  return (
    <ul className="flex flex-col gap-3">
      {people.map((p) => (
        <li key={p.barberId} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <h3 className="font-medium">{p.name}</h3>
            <span className="text-sm text-muted-foreground">Route: {p.route.label}</span>
          </div>
          <ul className="flex flex-col gap-2">
            {p.items.map((i) => (
              <li key={`${i.ref}-${i.stage}`} className="flex flex-col gap-0.5 border-t border-border pt-2 text-sm">
                <span className="font-medium">
                  {i.stageText}: {i.label}
                </span>
                <span className="leading-relaxed text-muted-foreground">
                  {i.whatNeeded}. {i.detail}.
                </span>
                <span className="text-muted-foreground">Email to {i.emailTo}</span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  )
}
