import { z } from 'zod'
import { transcriptionStartSchema } from './transcription'

const remainingSteps = {
  generateSuggestions: z.boolean(),
  applySessionDetails: z.boolean(),
}

export const sessionAutomationStartSchema = z.discriminatedUnion('start', [
  z.object({
    start: z.literal('recording'),
    recordingId: z.string().min(1),
    transcription: transcriptionStartSchema,
    speakerLabel: z.string().trim().min(1).max(200).nullable(),
    summarize: z.boolean(),
    ...remainingSteps,
  }),
  z.object({
    start: z.literal('transcript'),
    summarize: z.literal(true),
    ...remainingSteps,
  }),
]).superRefine((value, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: 'custom', path, message })
  if (value.generateSuggestions && !value.summarize) issue(['generateSuggestions'], 'Generate a summary before suggestions.')
  if (value.applySessionDetails && !value.generateSuggestions) issue(['applySessionDetails'], 'Generate suggestions before applying session details.')
  if (value.start === 'recording') {
    if (!value.transcription.formats.includes('segmented_json')) issue(['transcription', 'formats'], 'Segmented JSON is required to import a session transcript.')
    if (value.speakerLabel && !value.transcription.diarize) issue(['transcription', 'diarize'], 'Speaker labeling requires diarization.')
  }
})

export type SessionAutomationStartInput = z.infer<typeof sessionAutomationStartSchema>

export const sessionAutomationStartCommandSchema = sessionAutomationStartSchema.and(z.object({
  workflowId: z.uuid(),
  previousWorkflowId: z.string().nullable(),
}))

export type SessionAutomationStartCommand = z.infer<typeof sessionAutomationStartCommandSchema>
