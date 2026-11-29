import { randomUUID } from 'node:crypto'
import { and, count, eq, isNull, or } from 'drizzle-orm'
import { db } from '#server/db/client'
import { document, recording, session, sessionAutomation, summaryJob, summarySuggestion, transcriptionJob, user } from '#server/db/schema'
import type { Session, SessionAutomation as AutomationRow } from '#server/db/schema'
import type { SessionAutomation } from '#shared/types/session-automation'
import type { SessionAutomationStartCommand, SessionAutomationStartInput } from '#shared/schemas/session-automation'
import { sessionAutomationStartSchema } from '#shared/schemas/session-automation'
import { sessionUpdateSchema } from '#shared/schemas/session'
import { apiError } from '#server/utils/http'
import { buildCampaignWhereForPermission } from '#server/utils/campaign-auth'
import { TranscriptionService } from '#server/services/transcription.service'
import { getMirroredSuggestionTrackingId, SummaryService } from '#server/services/summary.service'
import { SummarySuggestionService } from '#server/services/summary-suggestion.service'

const findWorkflow = (sessionId: string) => db.select().from(sessionAutomation).where(eq(sessionAutomation.sessionId, sessionId)).get()
const toDto = (row: AutomationRow): SessionAutomation => ({
  id: row.id, recordingId: row.recordingId, status: row.status, stage: row.stage, errorMessage: row.errorMessage,
})

const sessionDocument = (sessionId: string, type: 'TRANSCRIPT' | 'SUMMARY') =>
  db.query.document.findFirst({ where: and(eq(document.sessionId, sessionId), eq(document.type, type)), with: { currentVersion: true } }).sync()

const documentRevision = (doc: { id: string; currentVersionId: string | null } | undefined) =>
  doc ? `${doc.id}:${doc.currentVersionId ?? ''}` : null

const summaryConfigError = (config: ReturnType<typeof useRuntimeConfig>) =>
  !config.n8n?.webhookUrlDefault ? 'n8n webhook URL is not configured.'
    : !config.n8n.webhookSecret ? 'Configure an n8n webhook secret before running automatic summary or suggestion generation.'
      : null

const ensureRevision = (current: ReturnType<typeof sessionDocument>, expected: string | null, name: string) => {
  if (documentRevision(current) !== expected) throw new Error(`${name} changed during automation or an interrupted run. Review the latest document version before continuing manually.`)
}

const runningWhere = (row: AutomationRow) => and(eq(sessionAutomation.id, row.id), eq(sessionAutomation.status, 'RUNNING'))
const setRunning = (row: AutomationRow, changes: Partial<typeof sessionAutomation.$inferInsert>) =>
  db.update(sessionAutomation).set(changes).where(runningWhere(row)).returning().get()

const claimJob = (row: AutomationRow, key: 'transcriptionJobId' | 'summaryJobId' | 'suggestionJobId') => {
  const id = randomUUID()
  const claimed = db.update(sessionAutomation).set({ [key]: id })
    .where(and(runningWhere(row), isNull(sessionAutomation[key]))).returning().get()
  return claimed ? id : null
}

const requireActive = (row: AutomationRow) => {
  const current = db.select().from(sessionAutomation).where(runningWhere(row)).get()
  if (!current) throw new Error('Automation is no longer running.')
  // A deferred operation must still be authorized if campaign access changed while a provider was processing.
  const actor = db.select({ id: user.id }).from(user).where(and(eq(user.id, row.userId), eq(user.isActive, true))).get()
  const sessionRow = db.select().from(session).where(and(eq(session.id, row.sessionId), buildCampaignWhereForPermission(row.userId, 'document.edit', session.campaignId))).get()
  if (!actor || !sessionRow) throw new Error('The user who started this automation no longer has permission to edit this session.')
  return sessionRow
}

// Provider callbacks may arrive before the submission response. The current runner sees the
// stored result when dispatch returns, and another runner must not launch the same stage.
const running = new Map<string, Promise<void>>()

export class SessionAutomationService {
  get(sessionId: string): SessionAutomation | null {
    const row = findWorkflow(sessionId)
    return row ? toDto(row) : null
  }

  create(target: Session, userId: string, command: SessionAutomationStartCommand) {
    const { workflowId, previousWorkflowId, ...input } = command
    const row = db.transaction((tx) => {
      const existing = findWorkflow(target.id)
      // A lost response can be retried without dispatching another paid request.
      if (existing?.id === workflowId) return existing
      if (existing?.status === 'RUNNING') {
        throw apiError(409, 'AUTOMATION_RUNNING', 'A workflow is already running for this session.')
      }
      if ((existing?.id ?? null) !== previousWorkflowId) {
        throw apiError(409, 'AUTOMATION_CHANGED', 'The session automation changed. Review its current status before starting another run.')
      }
      if (input.start === 'recording' && !tx.select({ id: recording.id }).from(recording)
        .where(and(eq(recording.id, input.recordingId), eq(recording.sessionId, target.id))).get()) {
        throw apiError(404, 'NOT_FOUND', 'Recording not found in this session.')
      }
      const transcript = sessionDocument(target.id, 'TRANSCRIPT')
      if (input.start === 'transcript' && !transcript?.currentVersion?.content.trim()) {
        throw apiError(400, 'VALIDATION_ERROR', 'Save a session transcript before starting automation.')
      }
      const config = useRuntimeConfig()
      const errorMessage = (input.start === 'recording' && !config.elevenlabs?.apiKey ? 'ElevenLabs API key is not configured.' : null)
        ?? (input.summarize ? summaryConfigError(config) : null)
      tx.delete(sessionAutomation).where(eq(sessionAutomation.sessionId, target.id)).run()
      return tx.insert(sessionAutomation).values({
        id: workflowId,
        sessionId: target.id,
        userId,
        recordingId: input.start === 'recording' ? input.recordingId : null,
        stage: input.start === 'recording' ? 'TRANSCRIPTION' : 'SUMMARY',
        status: errorMessage ? 'FAILED' : 'RUNNING',
        request: input,
        transcriptRevision: documentRevision(transcript),
        summaryRevision: documentRevision(sessionDocument(target.id, 'SUMMARY')),
        originalTitle: target.title,
        originalNotes: target.notes,
        errorMessage,
      }).returning().get()!
    }, { behavior: 'immediate' })
    return toDto(row)
  }

  stop(sessionId: string, workflowId: string) {
    const row = findWorkflow(sessionId)
    if (!row) throw apiError(404, 'NOT_FOUND', 'Session automation not found.')
    if (row.id !== workflowId) throw apiError(409, 'AUTOMATION_CHANGED', 'The workflow changed. Review its current status before stopping it.')
    if (row.status !== 'RUNNING') return toDto(row)
    const stopped = setRunning(row, { status: 'FAILED', errorMessage: 'Automation stopped. Submitted provider jobs may still finish; continue manually from the saved results.' })
    return stopped ? toDto(stopped) : this.get(sessionId)
  }

  assertSourceDeletable(sessionId: string, recordingId?: string) {
    const workflow = findWorkflow(sessionId)
    if (workflow?.status === 'RUNNING' && (!recordingId || workflow.recordingId === recordingId)) {
      throw apiError(409, 'AUTOMATION_RUNNING', 'Stop the active session automation before deleting its source.')
    }
  }

  advance(sessionId: string): Promise<void> {
    const row = findWorkflow(sessionId)
    if (!row || row.status !== 'RUNNING') return Promise.resolve()
    const current = running.get(row.id)
    if (current) return current
    const next = this.run(row).finally(() => running.delete(row.id))
    running.set(row.id, next)
    return next
  }

  advanceForJob(jobId: string): Promise<void> {
    const row = db.select({ sessionId: sessionAutomation.sessionId }).from(sessionAutomation).where(and(
      eq(sessionAutomation.status, 'RUNNING'),
      or(eq(sessionAutomation.transcriptionJobId, jobId), eq(sessionAutomation.summaryJobId, jobId), eq(sessionAutomation.suggestionJobId, jobId)),
    )).get()
    return row ? this.advance(row.sessionId) : Promise.resolve()
  }

  requiresVerifiedSummaryCallback(trackingId: string) {
    return Boolean(db.select({ id: sessionAutomation.id }).from(sessionAutomation)
      .innerJoin(summaryJob, or(eq(sessionAutomation.summaryJobId, summaryJob.id), eq(sessionAutomation.suggestionJobId, summaryJob.id)))
      .where(and(eq(sessionAutomation.status, 'RUNNING'), or(
        eq(summaryJob.trackingId, trackingId),
        // A mirrored suggestion callback may arrive before the runner links that mirrored job.
        trackingId.startsWith('sugjob_') ? eq(summaryJob.trackingId, trackingId.slice(7)) : undefined,
      ))).get())
  }

  async resumeAll() {
    const rows = db.select().from(sessionAutomation).where(eq(sessionAutomation.status, 'RUNNING')).all()
    await Promise.all(rows.map(row => {
      const transcription = row.stage === 'TRANSCRIPTION' && row.transcriptionJobId
        ? db.select({ status: transcriptionJob.status }).from(transcriptionJob).where(eq(transcriptionJob.id, row.transcriptionJobId)).get() : null
      const summaryId = row.stage === 'SUMMARY' ? row.summaryJobId : row.stage === 'SUGGESTIONS' ? row.suggestionJobId : null
      const summary = summaryId ? db.select({ status: summaryJob.status }).from(summaryJob).where(eq(summaryJob.id, summaryId)).get() : null
      if (transcription?.status === 'SENDING' || summary?.status === 'QUEUED') {
        setRunning(row, { status: 'FAILED', errorMessage: 'Provider submission was interrupted by a restart. Check the provider job and continue manually.' })
        return
      }
      return this.advance(row.sessionId)
    }))
  }

  private async run(original: AutomationRow) {
    try {
      while (true) {
        const row = findWorkflow(original.sessionId)
        if (!row || row.id !== original.id || row.status !== 'RUNNING') return
        const target = requireActive(row)
        const input = sessionAutomationStartSchema.parse(row.request)
        if (!await this.advanceStage(row, target, input)) return
      }
    } catch (error) {
      let message = error instanceof Error ? error.message : 'Unable to complete session automation.'
      const config = useRuntimeConfig()
      for (const secret of [config.n8n?.webhookUrlDefault, config.n8n?.webhookSecret, config.elevenlabs?.apiKey, config.elevenlabs?.webhookSecret]) {
        if (secret) message = message.replaceAll(secret, '[configured provider]')
      }
      setRunning(original, { status: 'FAILED', errorMessage: message })
    }
  }

  // Return true only after an operation changed job/stage state; false waits for a callback or is terminal.
  private async advanceStage(row: AutomationRow, target: Session, input: SessionAutomationStartInput): Promise<boolean> {
    if (row.stage === 'TRANSCRIPTION') {
      if (input.start !== 'recording') throw new Error('Recording transcription settings are missing.')
      if (!row.transcriptionJobId) {
        const config = useRuntimeConfig()
        if (!config.elevenlabs?.apiKey) throw new Error('ElevenLabs API key is not configured.')
        const source = db.query.recording.findFirst({ where: and(eq(recording.id, input.recordingId), eq(recording.sessionId, row.sessionId)), with: { artifact: true } }).sync()
        if (!source) throw new Error('The recording was removed. Upload or select a recording to continue.')
        ensureRevision(sessionDocument(row.sessionId, 'TRANSCRIPT'), row.transcriptRevision, 'Transcript')
        const jobId = claimJob(row, 'transcriptionJobId')
        if (!jobId) return false
        const useVerifiedWebhook = Boolean(config.elevenlabs.webhookId && config.elevenlabs.webhookSecret)
        await new TranscriptionService(config.elevenlabs.apiKey, config.elevenlabs.webhookId, useVerifiedWebhook).startTranscription({
          ...input.transcription, jobId, recordingId: source.id, sessionId: target.id,
          campaignId: target.campaignId, storageKey: source.artifact.storageKey,
        })
        return true
      }
      const job = db.select().from(transcriptionJob).where(eq(transcriptionJob.id, row.transcriptionJobId)).get()
      if (!job) throw new Error('The transcription job no longer exists or submission was interrupted. Start again from the recording.')
      if (job.status === 'FAILED') throw new Error(job.errorMessage || 'Transcription failed.')
      if (job.status !== 'COMPLETED') return false
      return Boolean(setRunning(row, { stage: 'TRANSCRIPT' }))
    }

    if (row.stage === 'TRANSCRIPT') {
      if (input.start !== 'recording' || !row.transcriptionJobId) throw new Error('Transcription job is missing.')
      const job = db.query.transcriptionJob.findFirst({ where: eq(transcriptionJob.id, row.transcriptionJobId), with: { recording: { with: { session: true } }, artifacts: { with: { artifact: true } } } }).sync()
      const artifact = job?.artifacts.find(item => item.format === 'SEGMENTED_JSON')
      if (!job || !artifact) throw new Error('No segmented JSON artifact was returned. Retrieve or import the transcript manually.')
      const doc = await TranscriptionService.applyTranscript({
        job, artifactId: artifact.artifactId, createdByUserId: row.userId, speakerLabel: input.speakerLabel,
        beforeApply: () => {
          requireActive(row)
          ensureRevision(sessionDocument(row.sessionId, 'TRANSCRIPT'), row.transcriptRevision, 'Transcript')
        },
      })
      if (!input.summarize) {
        setRunning(row, { status: 'COMPLETED', transcriptRevision: documentRevision(doc) })
        return false
      }
      return Boolean(setRunning(row, { stage: 'SUMMARY', transcriptRevision: documentRevision(doc) }))
    }

    if (row.stage === 'SUMMARY') {
      const transcript = sessionDocument(row.sessionId, 'TRANSCRIPT')
      ensureRevision(transcript, row.transcriptRevision, 'Transcript')
      ensureRevision(sessionDocument(row.sessionId, 'SUMMARY'), row.summaryRevision, 'Summary')
      if (!transcript?.currentVersion?.content.trim()) throw new Error('The saved transcript has no content.')
      const service = new SummaryService()
      if (!row.summaryJobId) {
        const configError = summaryConfigError(useRuntimeConfig())
        if (configError) throw new Error(configError)
        const jobId = claimJob(row, 'summaryJobId')
        if (!jobId) return false
        await service.startSummarization({ jobId, documentId: transcript.id, userId: row.userId, mode: 'async' })
        return true
      }
      const job = db.select().from(summaryJob).where(eq(summaryJob.id, row.summaryJobId)).get()
      if (!job) throw new Error('The summary job no longer exists or submission was interrupted. Continue from the saved transcript.')
      if (job.status === 'FAILED') throw new Error(job.errorMessage || 'Summary generation failed.')
      if (job.status !== 'READY_FOR_REVIEW' && job.status !== 'APPLIED') return false
      const applied = await service.applySummaryFromJob(job.id, row.userId)
      if (!applied) throw new Error('The generated summary could not be applied.')
      const summaryRevision = documentRevision(sessionDocument(row.sessionId, 'SUMMARY'))
      if (!input.generateSuggestions) {
        setRunning(row, { status: 'COMPLETED', summaryRevision })
        return false
      }
      const mirrored = db.select({ id: summaryJob.id }).from(summaryJob).where(eq(summaryJob.trackingId, getMirroredSuggestionTrackingId(job.trackingId))).get()
      return Boolean(setRunning(row, { stage: 'SUGGESTIONS', summaryRevision, suggestionJobId: mirrored?.id ?? null }))
    }

    if (row.stage === 'SUGGESTIONS') {
      ensureRevision(sessionDocument(row.sessionId, 'TRANSCRIPT'), row.transcriptRevision, 'Transcript')
      ensureRevision(sessionDocument(row.sessionId, 'SUMMARY'), row.summaryRevision, 'Summary')
      if (!row.summaryJobId) throw new Error('The generated summary job is missing.')
      if (!row.suggestionJobId) {
        const configError = summaryConfigError(useRuntimeConfig())
        if (configError) throw new Error(configError)
        const jobId = claimJob(row, 'suggestionJobId')
        if (!jobId) return false
        await new SummaryService().startSuggestionGeneration({ jobId, sessionId: row.sessionId, userId: row.userId, summaryJobId: row.summaryJobId, mode: 'async' })
        return true
      }
      const job = db.select().from(summaryJob).where(eq(summaryJob.id, row.suggestionJobId)).get()
      if (!job) throw new Error('The suggestion job no longer exists or submission was interrupted. Continue from the saved summary.')
      if (job.status === 'FAILED') throw new Error(job.errorMessage || 'Suggestion generation failed.')
      if (job.status !== 'READY_FOR_REVIEW' && job.status !== 'APPLIED') return false
      if (!input.applySessionDetails) {
        setRunning(row, { status: 'COMPLETED' })
        return false
      }
      return Boolean(setRunning(row, { stage: 'SESSION_DETAILS' }))
    }

    if (!row.suggestionJobId) throw new Error('The generated suggestion job is missing.')
    ensureRevision(sessionDocument(row.sessionId, 'TRANSCRIPT'), row.transcriptRevision, 'Transcript')
    ensureRevision(sessionDocument(row.sessionId, 'SUMMARY'), row.summaryRevision, 'Summary')
    if (target.title !== row.originalTitle || target.notes !== row.originalNotes) {
      throw new Error('Session title or notes changed during automation. Apply the suggestions manually to preserve those edits.')
    }
    const proposal = db.select().from(summarySuggestion).where(and(eq(summarySuggestion.summaryJobId, row.suggestionJobId), eq(summarySuggestion.entityType, 'SESSION'), eq(summarySuggestion.action, 'UPDATE'), eq(summarySuggestion.status, 'PENDING'))).get()
    const payload = proposal?.payload as { title?: unknown; notes?: unknown } | undefined
    const changes = sessionUpdateSchema.pick({ title: true, notes: true }).safeParse({ title: payload?.title, notes: payload?.notes })
    if (!proposal || !changes.success || (!changes.data.title && typeof changes.data.notes !== 'string')) {
      throw new Error('No valid session title or notes were suggested. Review the generated suggestions manually.')
    }
    const result = await new SummarySuggestionService().applySuggestion(row.userId, proposal.id, changes.data)
    if (result?.status !== 'APPLIED') throw new Error('The session suggestion could not be applied.')

    // Combined callbacks preserve a mirror in summary history; do not leave an identical session proposal available to reapply.
    if (row.summaryJobId) {
      const original = db.select().from(summarySuggestion).where(and(eq(summarySuggestion.summaryJobId, row.summaryJobId), eq(summarySuggestion.entityType, 'SESSION'), eq(summarySuggestion.action, 'UPDATE'), eq(summarySuggestion.status, 'PENDING'))).get()
      if (original && JSON.stringify(original.payload) === JSON.stringify(proposal.payload)) {
        db.update(summarySuggestion).set({ status: 'APPLIED' }).where(eq(summarySuggestion.id, original.id)).run()
        const remaining = db.select({ count: count() }).from(summarySuggestion).where(and(eq(summarySuggestion.summaryJobId, row.summaryJobId), eq(summarySuggestion.status, 'PENDING'))).get()!.count
        if (!remaining) db.update(summaryJob).set({ status: 'APPLIED' }).where(eq(summaryJob.id, row.summaryJobId)).run()
      }
    }
    setRunning(row, { status: 'COMPLETED' })
    return false
  }
}
