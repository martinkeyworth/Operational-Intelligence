const STEPS = ["Basic information", "Personal details"] as const

export function RegistrationSteps({ current }: { current: 1 | 2 }) {
  return (
    <ol className="flex items-center gap-3" aria-label="Registration steps">
      {STEPS.map((label, i) => {
        const n = (i + 1) as 1 | 2
        const state = n < current ? "done" : n === current ? "current" : "todo"
        return (
          <li key={label} className="flex items-center gap-2" aria-current={state === "current" ? "step" : undefined}>
            <span
              className={
                state === "todo"
                  ? "flex size-7 items-center justify-center rounded-full border border-border text-xs text-muted-foreground"
                  : "flex size-7 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground"
              }
            >
              {n}
            </span>
            <span className={state === "current" ? "text-sm font-medium text-foreground" : "text-sm text-muted-foreground"}>{label}</span>
            {n === 1 && <span className="h-px w-6 bg-border" aria-hidden="true" />}
          </li>
        )
      })}
    </ol>
  )
}
