import { useState } from 'react'
import type { Job, TimelineChange } from '@foresight/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { isApiError } from '@/lib/api'
import { invalidateAfterWrite } from '@/lib/query-client'

// Preview -> confirm -> job, shared by "Change details" and "Offboard". A save whose preview went
// out of date (409 `stale_preview`) stays on the confirm step: the preview runs again for the same
// body and HR confirms the fresh changes. Any other save error goes back to the form.

export type Step = 'form' | 'confirm' | 'job'

type Preview = { changes: TimelineChange[]; fingerprint: string }

type FlowOptions<B> = {
  preview: (body: B) => Promise<Preview>
  save: (body: B, fingerprint: string) => Promise<{ jobId: string }>
  onFinished: () => void
}

export const SAVED_TOAST = 'Saved. Policies are up to date.'

export const isStale = (error: unknown) => isApiError(error) && error.code === 'stale_preview'

/** After a write's job stops: refresh everything, say so, close. A failed job stays on screen. */
export const useFinishJob = (onFinished: () => void) => {
  const queryClient = useQueryClient()
  return (job: Job) => {
    void invalidateAfterWrite(queryClient)
    if (job.status === 'failed') return
    toast.success(SAVED_TOAST)
    onFinished()
  }
}

export const usePreviewedWrite = <B>({ preview, save, onFinished }: FlowOptions<B>) => {
  const [step, setStep] = useState<Step>('form')
  const [body, setBody] = useState<B | null>(null)

  const previewMutation = useMutation({ mutationFn: preview })
  const saveMutation = useMutation({
    mutationFn: (input: { body: B; fingerprint: string }) => save(input.body, input.fingerprint),
  })

  const check = (next: B) => {
    if (previewMutation.isPending) return
    saveMutation.reset()
    previewMutation.mutate(next, {
      onSuccess: () => {
        setBody(next)
        setStep('confirm')
      },
    })
  }

  const confirm = () => {
    const fingerprint = previewMutation.data?.fingerprint
    if (body === null || !fingerprint || saveMutation.isPending || previewMutation.isPending) return
    saveMutation.mutate(
      { body, fingerprint },
      {
        onSuccess: () => setStep('job'),
        onError: (error) => {
          if (isStale(error)) previewMutation.mutate(body)
          else setStep('form')
        },
      },
    )
  }

  const back = () => {
    saveMutation.reset()
    previewMutation.reset()
    setStep('form')
  }

  const finish = useFinishJob(onFinished)

  // The form shows a failed preview, or a save refused for its values (fields, manager loop...).
  const formError = step === 'form' ? (previewMutation.error ?? saveMutation.error ?? null) : null
  // The confirm step shows the out-of-date notice and a failed refresh of the preview.
  const confirmErrors =
    step === 'confirm' ? [saveMutation.error, previewMutation.error].filter(Boolean) : []

  return {
    step,
    check,
    confirm,
    back,
    finish,
    preview: previewMutation.data,
    jobId: saveMutation.data?.jobId ?? null,
    isChecking: previewMutation.isPending,
    isSaving: saveMutation.isPending,
    formError,
    confirmErrors,
  }
}
