import { afterAll, beforeAll, expect, it } from 'vitest'
import { Hash } from '@adonisjs/hash'
import { Scrypt } from '@adonisjs/hash/drivers/scrypt'
import { and, eq, inArray } from 'drizzle-orm'
import { createApiTestDatabase } from '../scripts/db-test-client'
import * as tables from '../../server/db/schema'
import { getApiTestBaseUrl } from '../scripts/api-test-context.mjs'

const db = createApiTestDatabase()
const baseUrl = getApiTestBaseUrl()
const cookies: Record<string, string> = {}
const userIds: string[] = []
let campaignId = ''
let sessionId = ''
let otherRecordingId = ''
let recordingId = ''

beforeAll(async () => {
  const password = 'session-automation-test-password'
  const passwordHash = await new Hash(new Scrypt({})).make(password)
  for (const role of ['owner', 'viewer', 'outsider']) {
    const email = `session-automation-${role}@example.com`
    const user = db.insert(tables.user).values({ email, name: `Automation ${role}`, passwordHash }).returning().get()!
    userIds.push(user.id)
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.230' },
      body: JSON.stringify({ email, password }),
    })
    expect(response.status).toBe(200)
    cookies[role] = response.headers.get('set-cookie')?.match(/nuxt-auth-session=[^;]+/)?.[0] || ''
  }
  campaignId = db.insert(tables.campaign).values({ ownerId: userIds[0]!, name: 'Automation campaign' }).returning().get()!.id
  db.insert(tables.campaignMember).values({ campaignId, userId: userIds[1]!, role: 'VIEWER', invitedByUserId: userIds[0]! }).run()
  sessionId = db.insert(tables.session).values({ campaignId, title: 'Automation session' }).returning().get()!.id
  const otherSessionId = db.insert(tables.session).values({ campaignId, title: 'Different session' }).returning().get()!.id
  const artifactId = db.insert(tables.artifact).values({
    campaignId, ownerId: userIds[0]!, provider: 'LOCAL', storageKey: `automation/${otherSessionId}/recording.mp3`, mimeType: 'audio/mpeg', byteSize: 1,
  }).returning().get()!.id
  otherRecordingId = db.insert(tables.recording).values({ sessionId: otherSessionId, artifactId, kind: 'AUDIO', filename: 'other.mp3', mimeType: 'audio/mpeg', byteSize: 1 }).returning().get()!.id
  const sourceArtifact = db.insert(tables.artifact).values({
    campaignId, ownerId: userIds[0]!, provider: 'LOCAL', storageKey: `automation/${sessionId}/recording.mp3`, mimeType: 'audio/mpeg', byteSize: 1,
  }).returning().get()!
  recordingId = db.insert(tables.recording).values({ sessionId, artifactId: sourceArtifact.id, kind: 'AUDIO', filename: 'source.mp3', mimeType: 'audio/mpeg', byteSize: 1 }).returning().get()!.id
}, 120_000)

afterAll(() => {
  if (campaignId) db.delete(tables.campaign).where(eq(tables.campaign.id, campaignId)).run()
  if (userIds.length) {
    db.delete(tables.artifact).where(inArray(tables.artifact.ownerId, userIds)).run()
    db.delete(tables.user).where(inArray(tables.user.id, userIds)).run()
  }
  db.$client.close()
})

const automation = (role: string, body?: Record<string, unknown>) => fetch(`${baseUrl}/api/sessions/${sessionId}/automation`, {
  method: body ? 'POST' : 'GET',
  headers: { cookie: cookies[role] || '', 'content-type': 'application/json' },
  ...(body ? { body: JSON.stringify({ workflowId: crypto.randomUUID(), previousWorkflowId: null, ...body }) } : {}),
})

it('scopes workflow automation to the session and rejects invalid dependencies before dispatch', async () => {
  const initial = await automation('owner')
  expect(initial.status).toBe(200)
  expect(await initial.json()).toMatchObject({ data: null })

  const resume = { start: 'transcript', summarize: true, generateSuggestions: false, applySessionDetails: false }
  expect((await automation('anonymous', resume)).status).toBe(401)
  expect([403, 404]).toContain((await automation('viewer', resume)).status)
  expect([403, 404]).toContain((await automation('outsider', resume)).status)
  expect([403, 404]).toContain((await automation('outsider')).status)

  // No provider requests should be possible in any case below.
  expect((await automation('owner', { ...resume, applySessionDetails: true })).status).toBe(400)
  const transcribe = {
    start: 'recording', recordingId: otherRecordingId, transcription: { formats: ['segmented_json'], numSpeakers: 4 },
    speakerLabel: 'DM (Example)', summarize: false, generateSuggestions: false, applySessionDetails: false,
  }
  expect((await automation('owner', { ...transcribe, generateSuggestions: true })).status).toBe(400)
  expect((await automation('owner', { ...transcribe, transcription: { formats: ['txt'], numSpeakers: 4 } })).status).toBe(400)
  expect([400, 404]).toContain((await automation('owner', transcribe)).status)
  expect([400, 404, 409]).toContain((await automation('owner', resume)).status)
  expect(await (await automation('owner')).json()).toMatchObject({ data: null })
})

it('reports the persistent workflow, rejects a competing start and lets an editor stop chaining', async () => {
  const request = { start: 'transcript', summarize: true, generateSuggestions: true, applySessionDetails: true }
  const workflow = db.insert(tables.sessionAutomation).values({
    sessionId, userId: userIds[0]!, recordingId, stage: 'SUMMARY', status: 'RUNNING', request, originalTitle: 'Automation session',
  }).returning().get()!
  try {
    const result = await automation('owner')
    expect(result.status).toBe(200)
    expect(await result.json()).toMatchObject({ data: { id: workflow.id, recordingId, stage: 'SUMMARY', status: 'RUNNING', errorMessage: null } })
    expect((await fetch(`${baseUrl}/api/recordings/${recordingId}`, { method: 'DELETE', headers: { cookie: cookies.owner! } })).status).toBe(409)
    const competingStart = await automation('owner', request)
    expect(competingStart.status).toBe(409)

    const stop = (role: string, workflowId = workflow.id) => fetch(`${baseUrl}/api/sessions/${sessionId}/automation`, {
      method: 'PATCH', headers: { cookie: cookies[role] || '', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'stop', workflowId }),
    })
    expect([403, 404]).toContain((await stop('viewer')).status)
    expect((await stop('owner', 'stale-workflow')).status).toBe(409)
    expect(await (await automation('owner')).json()).toMatchObject({ data: { id: workflow.id, status: 'RUNNING' } })
    const stopped = await stop('owner')
    expect(stopped.status).toBe(200)
    expect(await stopped.json()).toMatchObject({ data: { id: workflow.id, status: 'FAILED', stage: 'SUMMARY', errorMessage: expect.any(String) } })
    expect(await (await automation('owner')).json()).toMatchObject({ data: { id: workflow.id, status: 'FAILED' } })
  } finally {
    db.delete(tables.sessionAutomation).where(eq(tables.sessionAutomation.id, workflow.id)).run()
  }
})

it('advances from an authenticated combined callback and only applies the session suggestion once', async () => {
  const transcript = db.insert(tables.document).values({ campaignId, sessionId, type: 'TRANSCRIPT', title: 'Saved transcript' }).returning().get()!
  const version = db.insert(tables.documentVersion).values({ documentId: transcript.id, versionNumber: 1, content: 'DM: The adventure begins.' }).returning().get()!
  db.update(tables.document).set({ currentVersionId: version.id }).where(eq(tables.document.id, transcript.id)).run()
  const job = db.insert(tables.summaryJob).values({
    campaignId, sessionId, documentId: transcript.id, trackingId: `automation-callback-${sessionId}`, status: 'SENT', mode: 'ASYNC', kind: 'SUMMARY_GENERATION',
  }).returning().get()!
  const workflow = db.insert(tables.sessionAutomation).values({
    sessionId, userId: userIds[0]!, stage: 'SUMMARY', status: 'RUNNING', summaryJobId: job.id,
    request: { start: 'transcript', summarize: true, generateSuggestions: true, applySessionDetails: true },
    transcriptRevision: `${transcript.id}:${version.id}`, originalTitle: 'Automation session',
  }).returning().get()!
  const payload = {
    trackingId: job.trackingId, status: 'COMPLETED', summaryContent: 'The adventurers gathered.',
    suggestions: { session: { action: 'update', title: 'The First Adventure', notes: 'The group met.' }, quests: [{ action: 'create', title: 'Find the lost map' }] },
  }
  const callback = (secret: string) => fetch(`${baseUrl}/api/webhooks/n8n/summary`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-secret': secret }, body: JSON.stringify(payload),
  })
  expect((await fetch(`${baseUrl}/api/documents/${transcript.id}`, { method: 'DELETE', headers: { cookie: cookies.owner! } })).status).toBe(409)
  expect((await callback('invalid-secret')).status).toBe(401)
  expect((await callback('session-automation-local-test')).status).toBe(200)
  await expect.poll(() => db.select().from(tables.sessionAutomation).where(eq(tables.sessionAutomation.id, workflow.id)).get()?.status, { timeout: 10_000 }).toBe('COMPLETED')
  const verify = () => {
    expect(db.select().from(tables.session).where(eq(tables.session.id, sessionId)).get()).toMatchObject({ title: 'The First Adventure', notes: 'The group met.' })
    const summary = db.query.document.findFirst({ where: and(eq(tables.document.sessionId, sessionId), eq(tables.document.type, 'SUMMARY')), with: { currentVersion: true, versions: true } }).sync()!
    expect(summary.currentVersion?.content).toBe(payload.summaryContent)
    expect(summary.versions).toHaveLength(1)
    const completed = db.select().from(tables.sessionAutomation).where(eq(tables.sessionAutomation.id, workflow.id)).get()!
    const suggestions = db.select().from(tables.summarySuggestion).where(eq(tables.summarySuggestion.summaryJobId, completed.suggestionJobId!)).all()
    expect(suggestions).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityType: 'SESSION', status: 'APPLIED' }),
      expect.objectContaining({ entityType: 'QUEST', status: 'PENDING' }),
    ]))
    expect(db.select().from(tables.quest).where(eq(tables.quest.campaignId, campaignId)).all()).toEqual([])
  }
  verify()
  expect((await callback('session-automation-local-test')).status).toBe(200)
  verify()
})
