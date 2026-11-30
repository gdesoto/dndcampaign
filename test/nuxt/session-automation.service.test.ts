import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, asc, eq } from 'drizzle-orm'
import { useRuntimeConfig } from '#app'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDatabase, type Database } from '../../server/db/connection'
import * as tables from '../../server/db/schema'
import { sessionAutomationStartSchema, type SessionAutomationStartInput } from '../../shared/schemas/session-automation'
import { n8nWebhookPayloadSchema } from '../../shared/schemas/summarization'
import { parseTranscriptSegments, serializeTranscriptSegments } from '../../shared/utils/transcript'

const harness = vi.hoisted(() => ({
  database: undefined as Database | undefined,
  convert: vi.fn(), getObject: vi.fn(), putObjectStream: vi.fn(), fetch: vi.fn(),
  config: { elevenlabs: { apiKey: 'test-key', webhookId: 'webhook-id', webhookSecret: 'eleven-secret' }, n8n: { webhookUrlDefault: 'https://example.test/webhook', webhookSecret: 'n8n-secret' }, public: { appUrl: 'https://app.example.test' } },
}))

vi.mock('#server/db/client', () => ({ get db() { return harness.database } }))
vi.mock('@elevenlabs/elevenlabs-js', () => ({
  ElevenLabsClient: class { speechToText = { convert: harness.convert } },
}))
vi.mock('#server/services/storage/storage.factory', () => ({
  getStorageAdapter: () => ({ getObject: harness.getObject, putObjectStream: harness.putObjectStream, deleteObject: vi.fn() }),
}))
vi.mock('#build/fetch', async (importOriginal) => {
  const original = await importOriginal<typeof import('#build/fetch')>()
  return {
    ...original,
    $fetch: (url: string, options?: unknown) => url === 'https://example.test/webhook'
      ? harness.fetch(url, options)
      : original.$fetch(url, options as Parameters<typeof original.$fetch>[1]),
  }
})

const { SessionAutomationService } = await import('#server/services/session-automation.service')
const { TranscriptionService } = await import('#server/services/transcription.service')
const { SummaryService } = await import('#server/services/summary.service')
const { DocumentService } = await import('#server/services/document.service')

let db: Database
let session: tables.Session
let service: InstanceType<typeof SessionAutomationService>
const objects = new Map<string, Buffer>()
const rawTranscript = JSON.stringify({ segments: [
  { text: 'The party enters the tavern.', start: 0, end: 2, speaker_id: 'speaker_0' },
  { text: 'I order ale.', start: 2, end: 3, speaker_id: 'speaker_1' },
  { text: 'I talk to the innkeeper.', words: [{ start: 3, end: 5, speaker_id: 'speaker_2' }] },
] })

const request = (overrides: Record<string, unknown> = {}) => sessionAutomationStartSchema.parse({
  start: 'recording', recordingId: 'recording', transcription: { formats: ['segmented_json'], numSpeakers: 3 },
  speakerLabel: 'DM (Alex)', summarize: true, generateSuggestions: true, applySessionDetails: true, ...overrides,
})
const remaining = sessionAutomationStartSchema.parse({ start: 'transcript', summarize: true, generateSuggestions: true, applySessionDetails: true })
const workflow = () => db.select().from(tables.sessionAutomation).where(eq(tables.sessionAutomation.sessionId, session.id)).get()!
const start = (input: SessionAutomationStartInput) => service.create(session, 'owner', {
  ...input, workflowId: crypto.randomUUID(), previousWorkflowId: service.get(session.id)?.id ?? null,
})
const job = (kind: tables.SummaryJobKind) => db.select().from(tables.summaryJob).where(eq(tables.summaryJob.kind, kind)).get()!
const document = (type: 'TRANSCRIPT' | 'SUMMARY') => db.query.document.findFirst({ where: and(eq(tables.document.sessionId, session.id), eq(tables.document.type, type)), with: { currentVersion: true } }).sync()
const asCallback = (jobId: string, content = rawTranscript) => ({
  type: 'speech_to_text_transcription', data: {
    webhook_metadata: { transcriptionJobId: jobId }, transcription: {
      transcription_id: 'external-1', additional_formats: [{ requested_format: 'segmented_json', content }],
    },
  },
})

const completeTranscription = async () => {
  const id = workflow().transcriptionJobId!
  await new TranscriptionService('test-key').ingestWebhook(asCallback(id), true)
  await service.advanceForJob(id)
  return id
}

const saveTranscript = async (content = 'DM: Opening narration') => new DocumentService().upsertForSession(session.id, 'TRANSCRIPT', {
  campaignId: session.campaignId, title: 'Transcript', content, format: 'PLAINTEXT', source: 'USER_EDIT', createdByUserId: 'owner',
})

beforeEach(() => {
  db = createDatabase(':memory:')
  harness.database = db
  migrate(db, { migrationsFolder: resolve('drizzle') })
  objects.clear()
  objects.set('recording.mp3', Buffer.from('test audio'))
  harness.config.elevenlabs.apiKey = 'test-key'
  harness.config.elevenlabs.webhookId = 'webhook-id'
  harness.config.elevenlabs.webhookSecret = 'eleven-secret'
  harness.config.n8n.webhookUrlDefault = 'https://example.test/webhook'
  harness.config.n8n.webhookSecret = 'n8n-secret'
  harness.getObject.mockReset().mockImplementation(async (key: string) => {
    const content = objects.get(key)
    if (!content) throw new Error('Missing file')
    return { stream: Readable.from([content]) }
  })
  harness.putObjectStream.mockReset().mockImplementation(async (key: string, stream: Readable) => {
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(Buffer.from(chunk))
    const content = Buffer.concat(chunks)
    objects.set(key, content)
    return { storageKey: key, byteSize: content.length }
  })
  harness.convert.mockReset().mockResolvedValue({ requestId: 'request-1' })
  harness.fetch.mockReset().mockResolvedValue({ accepted: true })
  const config = useRuntimeConfig()
  Object.assign(config, { elevenlabs: harness.config.elevenlabs, n8n: harness.config.n8n })
  config.public.appUrl = harness.config.public.appUrl
  db.insert(tables.user).values({ id: 'owner', name: 'Owner', email: 'automation-owner@example.test' }).run()
  db.insert(tables.campaign).values({ id: 'campaign', ownerId: 'owner', name: 'Campaign' }).run()
  session = db.insert(tables.session).values({ id: 'session', campaignId: 'campaign', title: 'Untitled', notes: 'Old notes' }).returning().get()!
  db.insert(tables.artifact).values({ id: 'recording-artifact', ownerId: 'owner', campaignId: 'campaign', provider: 'LOCAL', storageKey: 'recording.mp3', mimeType: 'audio/mpeg', byteSize: 10 }).run()
  db.insert(tables.recording).values({ id: 'recording', sessionId: session.id, kind: 'AUDIO', filename: 'recording.mp3', mimeType: 'audio/mpeg', byteSize: 10, artifactId: 'recording-artifact' }).run()
  service = new SessionAutomationService()
})

afterEach(() => {
  db.$client.close()
})

describe('session recording automation', () => {
  it('correlates jobs before dispatch, saves labeled segmented JSON, applies only session suggestions and tolerates repeated callbacks/recovery', async () => {
    // Exercise a callback before the provider acknowledges submission; the job must never regress to SENT.
    harness.convert.mockImplementationOnce(async (payload) => {
      const id = payload.webhookMetadata.transcriptionJobId
      expect(workflow().transcriptionJobId).toBe(id)
      await expect(new TranscriptionService('test-key').ingestWebhook(asCallback(id))).rejects.toMatchObject({ statusCode: 401 })
      await new TranscriptionService('test-key').ingestWebhook(asCallback(id), true)
      return { requestId: 'request-1' }
    })
    const started = start(request())
    expect(started).toMatchObject({ status: 'RUNNING', stage: 'TRANSCRIPTION' })
    await service.advance(session.id)
    expect(service.get(session.id)).toMatchObject({ status: 'RUNNING', stage: 'SUMMARY' })
    const transcriptionId = workflow().transcriptionJobId!
    expect(db.select().from(tables.transcriptionJob).get()).toMatchObject({ id: transcriptionId, status: 'COMPLETED' })
    const transcript = document('TRANSCRIPT')!
    expect(transcript).toMatchObject({ recordingId: 'recording', currentVersion: { source: 'SPEAKER_LABELING', versionNumber: 2 } })
    const versions = await new DocumentService().listVersions(transcript.id, { includeContent: true })
    expect(versions.map(({ versionNumber, source }) => ({ versionNumber, source }))).toEqual([
      { versionNumber: 2, source: 'SPEAKER_LABELING' }, { versionNumber: 1, source: 'ELEVENLABS_IMPORT' },
    ])
    const original = db.select().from(tables.documentVersion).where(eq(tables.documentVersion.id, versions[1]!.id)).get()!
    expect(parseTranscriptSegments(original.content).map(segment => segment.speaker)).toEqual(['speaker_0', 'speaker_1', 'speaker_2'])
    expect(transcript.currentVersionId).toBe(versions[0]!.id)
    expect(parseTranscriptSegments(document('TRANSCRIPT')!.currentVersion!.content)).toMatchObject([
      { speaker: 'DM (Alex)', startMs: 0, endMs: 2000 }, { speaker: 'Player', startMs: 2000 }, { speaker: 'Player', endMs: 5000 },
    ])
    const summaryJob = job('SUMMARY_GENERATION')
    expect(summaryJob.id).toBe(workflow().summaryJobId)
    expect(harness.fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ body: expect.objectContaining({ transcript: expect.objectContaining({ content: expect.stringContaining('DM (Alex): The party') }) }) }))

    const callback = {
      trackingId: summaryJob.trackingId, summaryContent: { fullSummary: 'The party visits the tavern.' },
      suggestions: { session: { action: 'update' as const, title: 'The Tavern', notes: 'Met the innkeeper.' }, quests: [{ action: 'create' as const, title: 'Find the clue' }] },
    }
    await new SummaryService().handleSummaryResult({ ...callback, status: 'PROCESSING', summaryContent: 'Partial content' })
    await service.advanceForJob(summaryJob.id)
    expect(service.get(session.id)).toMatchObject({ status: 'RUNNING', stage: 'SUMMARY' })
    expect(document('SUMMARY')).toBeUndefined()
    await new SummaryService().handleSummaryResult(callback)
    await service.advanceForJob(summaryJob.id)
    expect(service.get(session.id)).toMatchObject({ status: 'COMPLETED', stage: 'SESSION_DETAILS' })
    expect(document('SUMMARY')?.currentVersion).toMatchObject({ content: 'The party visits the tavern.', source: 'N8N_IMPORT' })
    expect(db.select().from(tables.session).get()).toMatchObject({ title: 'The Tavern', notes: 'Met the innkeeper.' })
    expect(db.select().from(tables.quest).all()).toEqual([])
    const suggestions = db.select().from(tables.summarySuggestion).all()
    expect(suggestions.filter(item => item.entityType === 'SESSION').map(item => item.status)).toEqual(['APPLIED', 'APPLIED'])
    expect(suggestions.filter(item => item.entityType === 'QUEST').map(item => item.status)).toEqual(['PENDING', 'PENDING'])
    expect(harness.fetch).toHaveBeenCalledTimes(1)

    const before = db.select().from(tables.documentVersion).all()
    await new SummaryService().handleSummaryResult(callback)
    await new TranscriptionService('test-key').ingestWebhook(asCallback(transcriptionId), true)
    await service.advanceForJob(summaryJob.id)
    await new SessionAutomationService().resumeAll()
    expect(db.select().from(tables.documentVersion).all()).toEqual(before)
    expect(harness.convert).toHaveBeenCalledTimes(1)
    expect(harness.fetch).toHaveBeenCalledTimes(1)
    const restored = await new DocumentService().restoreVersion(transcript.id, versions[1]!.id)
    expect(parseTranscriptSegments(restored.currentVersion!.content).map(segment => segment.speaker)).toEqual(['speaker_0', 'speaker_1', 'speaker_2'])
  })

  it('preserves original speakers and permits resuming from a separately edited transcript with synchronous summary and suggestion responses', async () => {
    start(request({ speakerLabel: null, summarize: false, generateSuggestions: false, applySessionDetails: false }))
    await service.advance(session.id)
    await completeTranscription()
    expect(service.get(session.id)).toMatchObject({ status: 'COMPLETED', stage: 'TRANSCRIPT' })
    const segments = parseTranscriptSegments(document('TRANSCRIPT')!.currentVersion!.content)
    expect(segments.map(segment => segment.speaker)).toEqual(['speaker_0', 'speaker_1', 'speaker_2'])
    expect(await new DocumentService().listVersions(document('TRANSCRIPT')!.id)).toHaveLength(1)
    expect(harness.fetch).not.toHaveBeenCalled()
    segments[0]!.speaker = 'Manually labeled DM'
    await saveTranscript(serializeTranscriptSegments(segments))

    harness.fetch.mockImplementation(async (_url, { body }) => body.options.jobKind === 'SUMMARY_GENERATION'
      ? { trackingId: body.trackingId, summaryContent: 'Manual transcript summary' }
      : { trackingId: body.trackingId, suggestions: { session: { action: 'update', title: 'Manual continuation', notes: 'Saved notes' } } })
    start(remaining)
    await service.advance(session.id)
    expect(service.get(session.id)).toMatchObject({ status: 'COMPLETED', stage: 'SESSION_DETAILS', recordingId: null })
    expect(harness.fetch.mock.calls[0]?.[1].body.transcript.content).toContain('Manually labeled DM:')
    expect(harness.fetch.mock.calls[1]?.[1].body.summary).toMatchObject({ source: 'SUMMARY_JOB_META', content: 'Manual transcript summary', summaryJobId: workflow().summaryJobId })
    expect(db.select().from(tables.session).get()).toMatchObject({ title: 'Manual continuation', notes: 'Saved notes' })
    expect(harness.convert).toHaveBeenCalledTimes(1)
  })

  it('does not request suggestions again when the summary explicitly returns an empty result', async () => {
    await saveTranscript()
    harness.fetch.mockImplementationOnce(async (_url, { body }) => ({
      trackingId: body.trackingId, summaryContent: 'Nothing to suggest', suggestions: { quests: [], milestones: [] },
    }))
    start({ ...remaining, applySessionDetails: false })
    await service.advance(session.id)
    expect(service.get(session.id)).toMatchObject({ status: 'COMPLETED', stage: 'SUGGESTIONS' })
    expect(job('SUGGESTION_GENERATION').id).toBe(workflow().suggestionJobId)
    expect(db.select().from(tables.summarySuggestion).all()).toEqual([])
    expect(harness.fetch).toHaveBeenCalledTimes(1)
  })

  it('persists provider and document-conflict failures without overwriting manual work or resubmitting jobs', async () => {
    await saveTranscript('Original transcript')
    start(request())
    await service.advance(session.id)
    await new SessionAutomationService().resumeAll()
    expect(harness.convert).toHaveBeenCalledTimes(1)
    await saveTranscript('New manual transcript')
    await completeTranscription()
    expect(service.get(session.id)).toMatchObject({ status: 'FAILED', stage: 'TRANSCRIPT', errorMessage: expect.stringContaining('changed during automation') })
    expect(document('TRANSCRIPT')?.currentVersion?.content).toBe('New manual transcript')
    expect(harness.fetch).not.toHaveBeenCalled()

    start(remaining)
    await service.advance(session.id)
    const failure = n8nWebhookPayloadSchema.parse({ status: 'FAILED', trackingId: job('SUMMARY_GENERATION').trackingId, meta: { errorMessage: 'Provider unavailable' } })
    const summaryJob = await new SummaryService().handleSummaryResult(failure)
    await service.advanceForJob(summaryJob!.id)
    expect(service.get(session.id)).toMatchObject({ status: 'FAILED', stage: 'SUMMARY', errorMessage: 'Provider unavailable' })
    expect(document('SUMMARY')).toBeUndefined()

    harness.config.n8n.webhookUrlDefault = ''
    expect(start(remaining)).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('not configured') })
    expect(harness.fetch).toHaveBeenCalledTimes(1)
  })

  it('stops while a transcript artifact is loading, and a replacement automation cannot be affected by old callbacks', async () => {
    await saveTranscript('Original transcript')
    const initial = start(request())
    await service.advance(session.id)
    const oldJobId = workflow().transcriptionJobId!
    await new TranscriptionService('test-key').ingestWebhook(asCallback(oldJobId), true)
    let release!: () => void
    let started!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const loading = new Promise<void>(resolve => { started = resolve })
    harness.getObject.mockImplementationOnce(async () => {
      started()
      await blocked
      return { stream: Readable.from([rawTranscript]) }
    })
    const oldRun = service.advanceForJob(oldJobId)
    await loading
    expect(service.stop(session.id, initial.id)).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('stopped') })
    const replacement = start(remaining)
    expect(() => service.stop(session.id, initial.id)).toThrow('workflow changed')
    await service.advance(session.id)
    release()
    await oldRun
    await service.advanceForJob(oldJobId)
    expect(service.get(session.id)).toMatchObject({ id: replacement.id, status: 'RUNNING', stage: 'SUMMARY' })
    expect(document('TRANSCRIPT')?.currentVersion?.content).toBe('Original transcript')
    expect(harness.fetch).toHaveBeenCalledTimes(1)
  })

  it('uses a direct transcription result without a verified webhook, then reports configuration and terminal provider failures at the correct stage', async () => {
    const existing = await saveTranscript('Existing session transcript')
    harness.config.elevenlabs.webhookSecret = ''
    harness.config.n8n.webhookSecret = ''
    harness.convert.mockResolvedValueOnce({ transcriptionId: 'sync-external', additionalFormats: [{ requestedFormat: 'segmented_json', content: rawTranscript }] })
    expect(start(request())).toMatchObject({ status: 'FAILED', stage: 'TRANSCRIPTION', errorMessage: expect.stringContaining('webhook secret') })
    await service.advance(session.id)
    expect(harness.convert).not.toHaveBeenCalled()
    start(request({ summarize: false, generateSuggestions: false, applySessionDetails: false }))
    await service.advance(session.id)
    expect(harness.convert.mock.calls[0]?.[0]).toMatchObject({ webhook: false })
    expect(service.get(session.id)).toMatchObject({ status: 'COMPLETED', stage: 'TRANSCRIPT' })
    expect(harness.fetch).not.toHaveBeenCalled()
    const saved = document('TRANSCRIPT')!.currentVersion!
    const versions = db.select().from(tables.documentVersion).where(eq(tables.documentVersion.documentId, existing.id)).orderBy(asc(tables.documentVersion.versionNumber)).all()
    expect(versions.map(({ versionNumber, source }) => ({ versionNumber, source }))).toEqual([
      { versionNumber: 1, source: 'USER_EDIT' }, { versionNumber: 2, source: 'ELEVENLABS_IMPORT' }, { versionNumber: 3, source: 'SPEAKER_LABELING' },
    ])
    expect(versions[0]!.content).toBe('Existing session transcript')
    expect(saved.id).toBe(versions[2]!.id)

    harness.config.elevenlabs.webhookSecret = 'eleven-secret'
    start(request({ summarize: false, generateSuggestions: false, applySessionDetails: false }))
    await service.advance(session.id)
    const id = workflow().transcriptionJobId!
    const transcription = new TranscriptionService('test-key')
    await transcription.ingestWebhook({ data: { status: 'processing', webhook_metadata: { transcriptionJobId: id } } }, true)
    await service.advanceForJob(id)
    expect(service.get(session.id)).toMatchObject({ status: 'RUNNING', stage: 'TRANSCRIPTION' })
    expect(db.select().from(tables.transcriptionJob).where(eq(tables.transcriptionJob.id, id)).get()?.status).toBe('PROCESSING')
    await transcription.ingestWebhook({ type: 'speech_to_text_transcription_failed', data: { error: 'Audio could not be decoded', webhook_metadata: { transcriptionJobId: id } } }, true)
    await service.advanceForJob(id)
    expect(service.get(session.id)).toMatchObject({ status: 'FAILED', stage: 'TRANSCRIPTION', errorMessage: 'Audio could not be decoded' })
    expect(document('TRANSCRIPT')!.currentVersion).toEqual(saved)
  })

  it('reconciles repeated start commands and marks an interrupted provider submission without redispatching', async () => {
    const command = { ...request({ summarize: false, generateSuggestions: false, applySessionDetails: false }), workflowId: crypto.randomUUID(), previousWorkflowId: null }
    const started = service.create(session, 'owner', command)
    expect(service.create(session, 'owner', command)).toEqual(started)
    await service.advance(session.id)
    const id = workflow().transcriptionJobId!
    db.update(tables.transcriptionJob).set({ status: 'SENDING' }).where(eq(tables.transcriptionJob.id, id)).run()
    await new SessionAutomationService().resumeAll()
    expect(service.get(session.id)).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('interrupted by a restart') })
    expect(service.create(session, 'owner', command)).toMatchObject({ id: started.id, status: 'FAILED' })
    expect(harness.convert).toHaveBeenCalledTimes(1)
    const replacement = start(request({ summarize: false, generateSuggestions: false, applySessionDetails: false }))
    expect(() => service.create(session, 'owner', command)).toThrow('already running')
    service.stop(session.id, replacement.id)
    expect(() => service.create(session, 'owner', command)).toThrow('changed')
    await saveTranscript()
    start(remaining)
    await service.advance(session.id)
    const summaryId = workflow().summaryJobId!
    db.update(tables.summaryJob).set({ status: 'QUEUED' }).where(eq(tables.summaryJob.id, summaryId)).run()
    await new SessionAutomationService().resumeAll()
    expect(service.get(session.id)).toMatchObject({ status: 'FAILED', stage: 'SUMMARY', errorMessage: expect.stringContaining('interrupted by a restart') })
    expect(harness.fetch).toHaveBeenCalledTimes(1)
  })
})
