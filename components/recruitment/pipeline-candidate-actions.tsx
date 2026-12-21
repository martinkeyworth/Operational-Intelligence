"use client"

import { useActionState } from "react"
import { Button } from "@/components/ui/button"
import {
  approveOutreach,
  markOutreachSent,
  moveStage,
  recordReply,
  saveHireAndOnboard,
  type PipelineActionState,
} from "@/app/recruitment/pipeline/actions"
import { EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABEL, type PipelineStage } from "@/lib/recruitment/pipeline-shared"

function Result({ state }: { state: PipelineActionState }) {
  if (!state) return null
  return (
    <p role="status" className={state.ok ? "text-sm text-foreground" : "text-sm text-destructive"}>
      {state.message}
    </p>
  )
}

const field = "h-9 rounded-md border border-input bg-background px-2 text-sm"

export function PipelineCandidateActions({
  candidateId,
  stage,
  nextStages,
  canApprove,
}: {
  candidateId: number
  stage: PipelineStage
  nextStages: readonly PipelineStage[]
  canApprove: boolean
}) {
  const [moveState, moveAction, moving] = useActionState(moveStage, null)
  const [replyState, replyAction, replying] = useActionState(recordReply, null)
  const [approveState, approveAction, approving] = useActionState(approveOutreach, null)
  const [sentState, sentAction, marking] = useActionState(markOutreachSent, null)

  return (
    <div className="flex flex-col gap-2">
      {nextStages.length > 0 && (
        <form action={moveAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="candidateId" value={candidateId} />
          <label className="sr-only" htmlFor={`to-${candidateId}`}>Move to stage</label>
          <select id={`to-${candidateId}`} name="to" className={field} defaultValue={nextStages[0]}>
            {nextStages.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <Button type="submit" size="sm" variant="outline" disabled={moving}>Move</Button>
        </form>
      )}
      {stage === "Connected" && (
        <form action={replyAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="candidateId" value={candidateId} />
          <label className="sr-only" htmlFor={`reply-${candidateId}`}>Their reply</label>
          <input id={`reply-${candidateId}`} name="reply" placeholder="Paste their reply" className={`${field} min-w-0 flex-1`} />
          <Button type="submit" size="sm" variant="outline" disabled={replying}>Record reply</Button>
        </form>
      )}
      {(stage === "Connected" || stage === "Interested") && (
        <div className="flex flex-wrap gap-2">
          {canApprove && (
            <form action={approveAction}>
              <input type="hidden" name="candidateId" value={candidateId} />
              <Button type="submit" size="sm" disabled={approving}>Approve exact message</Button>
            </form>
          )}
          <form action={sentAction}>
            <input type="hidden" name="candidateId" value={candidateId} />
            <Button type="submit" size="sm" variant="outline" disabled={marking}>Mark sent</Button>
          </form>
        </div>
      )}
      <Result state={moveState} />
      <Result state={replyState} />
      <Result state={approveState} />
      <Result state={sentState} />
    </div>
  )
}

export function HireOnboardingForm({
  candidateId,
  sites,
  managers,
}: {
  candidateId: number
  sites: { id: number; name: string }[]
  managers: { id: string; name: string }[]
}) {
  const [state, action, pending] = useActionState(saveHireAndOnboard, null)
  const id = (k: string) => `${k}-${candidateId}`
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="candidateId" value={candidateId} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={id("jobRole")} className="text-sm font-medium">Job role</label>
          <input id={id("jobRole")} name="jobRole" className={field} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("siteId")} className="text-sm font-medium">Site</label>
          <select id={id("siteId")} name="siteId" className={field} defaultValue="">
            <option value="">Not set</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("managerUserId")} className="text-sm font-medium">Manager</label>
          <select id={id("managerUserId")} name="managerUserId" className={field} defaultValue="">
            <option value="">Not set</option>
            {managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("email")} className="text-sm font-medium">Email</label>
          <input id={id("email")} name="email" type="email" className={field} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("ecName")} className="text-sm font-medium">Emergency contact name</label>
          <input id={id("ecName")} name="emergencyContactName" className={field} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("ecPhone")} className="text-sm font-medium">Emergency contact phone</label>
          <input id={id("ecPhone")} name="emergencyContactPhone" className={field} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("startDate")} className="text-sm font-medium">Start date</label>
          <input id={id("startDate")} name="startDate" type="date" className={field} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("employmentType")} className="text-sm font-medium">Employment type</label>
          <select id={id("employmentType")} name="employmentType" className={field} defaultValue="">
            <option value="">Not set</option>
            {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t]}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("split")} className="text-sm font-medium">Barber split % (self-employed, max 80)</label>
          <input id={id("split")} name="barberSplitPct" type="number" min={1} max={80} className={field} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("careerPath")} className="text-sm font-medium">Career path</label>
          <input id={id("careerPath")} name="careerPath" className={field} />
        </div>
      </div>
      <div>
        <Button type="submit" size="sm" disabled={pending}>Save and start personnel record</Button>
      </div>
      <Result state={state} />
    </form>
  )
}
