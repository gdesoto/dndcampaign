import { getRequestHeader, readRawBody, isError } from 'h3'
import { ok, apiError } from '#server/utils/http'
import { TranscriptionService } from '#server/services/transcription.service'
import { SessionAutomationService } from '#server/services/session-automation.service'

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig()
  const rawBody = await readRawBody(event, false)
  if (!rawBody) {
    throw apiError(400, 'VALIDATION_ERROR', 'Missing webhook body')
  }
  const rawBodyText = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf-8')
  const service = new TranscriptionService(config.elevenlabs?.apiKey || '')

  let payload: unknown
  try {
    payload = await service.parseWebhookPayload({
      rawBodyText,
      webhookSecret: config.elevenlabs?.webhookSecret,
      signature: getRequestHeader(event, 'elevenlabs-signature') || undefined,
    })
  } catch (error) {
    if (isError(error)) throw error
    const code = (error as Error & { code?: string }).code
    if (code === 'MISSING_SIGNATURE' || code === 'INVALID_SIGNATURE') {
      throw apiError(401, 'UNAUTHORIZED', (error as Error).message)
    }
    throw apiError(400, 'VALIDATION_ERROR', (error as Error).message)
  }

  const job = await service.ingestWebhook(payload, Boolean(config.elevenlabs?.webhookSecret))
  if (job) event.waitUntil(new SessionAutomationService().advanceForJob(job.id))

  return ok({ received: true, jobId: job?.id || null })
})
