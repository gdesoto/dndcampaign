import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { NuxtPage } from '#components'
import { useRouter, useState, clearNuxtData, clearNuxtState } from '#imports'
import { useSessionWorkspaceContext } from '../../app/composables/useSessionWorkspaceContext'
import { actionMenuStub } from '../helpers/action-menu'

type Workspace = ReturnType<typeof useSessionWorkspaceContext>
type Options = { method?: string, body?: unknown }
const { request } = vi.hoisted(() => ({ request: vi.fn() }))
mockNuxtImport('useApi', () => () => ({ request }))
mockNuxtImport('useMediaPlayer', () => () => ({ playSource: vi.fn(), openDrawer: vi.fn(), stop: vi.fn(), state: ref({ source: null, isPlaying: false, autoplay: false, error: '', presentation: 'global' }) }))

const seen: Workspace[] = []
const probe = defineComponent({
  setup() {
    seen.push(useSessionWorkspaceContext())
    return () => h('div')
  },
})
const slotStub = { template: '<div><slot name="header" /><slot /><slot name="footer" /><slot name="actions" /></div>' }
const stubs = {
  CampaignTemplatesDetail: slotStub, SessionWorkflowTimeline: probe, SessionEditModal: true,
  UTooltip: slotStub, SharedActionMenu: actionMenuStub,
  SessionRecapPanel: true, SessionSummaryPanel: true, SessionSuggestionsPanel: true,
}

let workflow: Record<string, unknown> | null = null
let failStart = false
let loseStartResponse = false
let failStop = false
let uploadWait: Promise<unknown> | null = null
let hasTranscript = false
const workspaceResponse = () => ({
  session: { id: 's1', title: 'Session', guestDungeonMasterName: 'Morgan Vale', campaign: { dungeonMasterName: 'Alex Stone' } },
  recordings: [{ id: 'existing', artifactId: 'a0', kind: 'AUDIO', filename: 'old.mp3', byteSize: 1, createdAt: '2026-01-01' }],
  recaps: [],
  transcriptDoc: hasTranscript ? { id: 't1', type: 'TRANSCRIPT', currentVersion: { content: 'Transcript' } } : null,
  summaryDoc: null,
  access: { permissions: ['content.write', 'summary.run', 'recording.upload', 'recording.transcribe'] },
})
const calls = (method: string, suffix: string) =>
  request.mock.calls.filter(([url, options]) => (options?.method || 'GET') === method && String(url).endsWith(suffix))

let wrapper: VueWrapper | undefined
beforeAll(async () => {
  await Promise.all([
    import('../../app/pages/campaigns/[campaignId].vue'),
    import('../../app/pages/campaigns/[campaignId]/sessions/[sessionId].vue'),
    import('../../app/pages/campaigns/[campaignId]/sessions/[sessionId]/[step].vue'),
  ])
})
beforeEach(() => {
  clearNuxtData()
  clearNuxtState()
  useState('nuxt-session').value = { user: { id: 'u1' } }
  useState('nuxt-auth-ready').value = true
  seen.length = 0
  workflow = null
  failStart = false
  loseStartResponse = false
  failStop = false
  uploadWait = null
  hasTranscript = false
  request.mockReset().mockImplementation(async (url: string, options?: Options) => {
    if (url === '/api/campaigns/c1/workspace') return { campaign: { id: 'c1', name: 'Campaign' }, access: { permissions: ['content.write'] } }
    if (url.endsWith('/workspace')) return workspaceResponse()
    if (url.endsWith('/summaries/jobs')) return { jobs: [], latestSummaryJob: null, latestSuggestionJob: null, latestSummarySuggestions: [], latestSuggestionSuggestions: [] }
    if (url.includes('/glossary')) return [{ id: 'pc1', name: 'Thorin Oak', aliases: 'Jamie, Thor' }]
    if (url.endsWith('/recordings') && options?.method === 'POST') { await uploadWait; return { id: 'uploaded' } }
    if (url.endsWith('/automation')) {
      if (options?.method === 'POST') {
        if (failStart) throw new Error('Provider unavailable')
        const body = options.body as { workflowId: string, recordingId?: string }
        workflow = { id: body.workflowId, recordingId: body.recordingId ?? null, status: 'RUNNING', stage: body.recordingId ? 'TRANSCRIPTION' : 'SUMMARY', errorMessage: null }
        if (loseStartResponse) throw new Error('Lost response')
      }
      if (options?.method === 'PATCH') {
        if (failStop) throw new Error('Stop failed')
        workflow = { ...workflow!, status: 'FAILED', errorMessage: 'Stopped by user.' }
      }
      return workflow
    }
    throw new Error(`Unexpected request: ${options?.method || 'GET'} ${url}`)
  })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.useRealTimers()
})

async function open(path: string) {
  wrapper = await mountSuspended(defineComponent({ render: () => h(NuxtPage) }), { route: path, global: { stubs } })
  await flushPromises()
  await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0))
  return seen.at(-1)!
}
const button = (label: string) => {
  const match = wrapper!.findAll('button').find(candidate => candidate.text().trim() === label)
  expect(match, `Button not found: ${label}`).toBeDefined()
  return match!
}

describe('session recording automation', () => {
  it('configures an existing recording before starting, even when upload automation is off', async () => {
    const { automation } = await open('/campaigns/c1/sessions/s1/recordings')
    const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')
    const dialogButton = (label: string) => [...(dialog()?.querySelectorAll('button') || [])].find(item => item.textContent?.trim() === label)!
    expect(automation.form.enabled).toBe(false)
    await button('Run automation…').trigger('click')
    await vi.waitFor(() => expect(dialog()?.textContent).toContain('old.mp3'))
    const contents = dialog()?.textContent || ''
    expect(contents).toContain('Transcription settings')
    expect(contents).toContain('Use summary suggestions')
    expect(contents.indexOf('Transcription settings')).toBeLessThan(contents.indexOf('Speaker labels'))
    expect(contents.indexOf('Speaker labels')).toBeLessThan(contents.indexOf('Use summary suggestions'))
    expect(calls('POST', '/automation')).toHaveLength(0)
    dialogButton('Cancel').click()
    await vi.waitFor(() => expect(dialog()).toBeNull())
    expect(calls('POST', '/automation')).toHaveLength(0)

    await button('Run automation…').trigger('click')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    automation.form.speakerMode = 'custom'
    await nextTick()
    expect(dialogButton('Start automation').disabled).toBe(true)
    automation.form.customLabel = 'Narrator'
    automation.form.summarize = false
    await nextTick()
    failStart = true
    dialogButton('Start automation').click()
    await vi.waitFor(() => expect(dialog()?.textContent).toContain('Provider unavailable'))
    expect(automation.form.customLabel).toBe('Narrator')
    failStart = false
    dialogButton('Start automation').click()
    await vi.waitFor(() => expect(dialog()).toBeNull())
    expect(calls('POST', '/recordings')).toHaveLength(0)
    expect(calls('POST', '/automation')).toHaveLength(2)
    expect(calls('POST', '/automation')[1]![1].body).toMatchObject({ start: 'recording', recordingId: 'existing', speakerLabel: 'Narrator', summarize: false, generateSuggestions: false, applySessionDetails: false })
    expect(automation.form.enabled).toBe(false)
  })

  it('infers the DM, enforces step dependencies, and lets no-relabel opt back in', async () => {
    const { automation } = await open('/campaigns/c1/sessions/s1/recordings')
    const { form } = automation
    expect(form.enabled).toBe(false)
    expect(automation.speakerLabel).toBe('DM (Morgan)')
    form.enabled = true
    await vi.waitFor(() => expect(automation.dmNameOptions).toEqual(['Morgan', 'Alex', 'Jamie']))
    expect(wrapper!.text()).toContain('Use summary suggestions')
    expect(wrapper!.text()).toContain('Only request them separately if omitted.')

    form.summarize = false
    await nextTick()
    expect([form.generateSuggestions, form.applySessionDetails]).toEqual([false, false])
    form.summarize = true
    form.generateSuggestions = true
    await nextTick()
    expect(form.applySessionDetails).toBe(false)

    form.speakerMode = 'none'
    await nextTick()
    expect(automation.speakerLabel).toBeNull()
    expect([form.summarize, form.generateSuggestions]).toEqual([false, false])
    form.speakerMode = 'dm'
    await nextTick()
    expect([form.summarize, form.generateSuggestions, form.applySessionDetails]).toEqual([false, false, false])
    form.summarize = true
    await nextTick()
    expect(form.summarize).toBe(true)

    form.enabled = true
    form.speakerMode = 'custom'
    await nextTick()
    expect(automation.validationError).toContain('speaker label')
    form.customLabel = 'Narrator'
    automation.transcription.form.diarize = false
    await nextTick()
    expect(automation.validationError).toBe('Speaker labeling requires diarization.')
  })

  it('uploads once, retries only the failed automation start, then polls and stops', async () => {
    const workspace = await open('/campaigns/c1/sessions/s1/recordings')
    workspace.automation.form.enabled = true
    workspace.automation.transcription.form.formats.segmented_json = false
    workspace.recording.selectedFile = new File(['audio'], 'session.mp3')
    failStart = true
    await nextTick()
    await button('Upload recording').trigger('click')
    await flushPromises()

    expect(calls('POST', '/recordings')).toHaveLength(1)
    expect(calls('POST', '/automation')).toHaveLength(1)
    expect(calls('POST', '/automation')[0]![1].body).toMatchObject({
      start: 'recording', recordingId: 'uploaded', speakerLabel: 'DM (Morgan)',
      summarize: true, generateSuggestions: true, applySessionDetails: true,
      transcription: { formats: expect.arrayContaining(['segmented_json']) },
    })
    expect(wrapper!.text()).toContain('Recording uploaded; automation start could not be confirmed')

    failStart = false
    vi.useFakeTimers()
    await button('Retry automation').trigger('click')
    await flushPromises()
    expect(calls('POST', '/recordings')).toHaveLength(1)
    expect(calls('POST', '/automation')).toHaveLength(2)
    expect(calls('POST', '/automation')[0]![1].body).toEqual(calls('POST', '/automation')[1]![1].body)
    expect(wrapper!.text()).toContain('Automation running: Transcribing recording')

    const workspaceLoads = calls('GET', '/s1/workspace').length
    workflow = { ...workflow!, stage: 'TRANSCRIPT' }
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(wrapper!.text()).toContain('Importing transcript')
    expect(calls('GET', '/s1/workspace').length).toBeGreaterThan(workspaceLoads)

    failStop = true
    await button('Stop automation').trigger('click')
    await flushPromises()
    expect(wrapper!.text()).toContain('Stop failed')
    expect(wrapper!.text()).toContain('Importing transcript')
    failStop = false
    await button('Stop automation').trigger('click')
    await flushPromises()
    expect(calls('PATCH', '/automation')[0]![1].body).toEqual({ action: 'stop', workflowId: workflow!.id })
    expect(wrapper!.text()).toContain('Stopped by user.')
    // A stopped transcription is reconfigured explicitly, never retried with unknown settings.
    expect(wrapper!.findAll('button').some(candidate => candidate.text().includes('Retry automation'))).toBe(false)
    const automationLoads = calls('GET', '/automation').length
    await vi.advanceTimersByTimeAsync(15000)
    expect(calls('GET', '/automation')).toHaveLength(automationLoads)
  })

  it('blocks upload for invalid automation settings and continues from the saved transcript', async () => {
    hasTranscript = true
    const workspace = await open('/campaigns/c1/sessions/s1/recordings')
    workspace.automation.form.enabled = true
    workspace.automation.form.speakerMode = 'custom'
    workspace.recording.selectedFile = new File(['audio'], 'session.mp3')
    await nextTick()
    expect((button('Upload recording').element as HTMLButtonElement).disabled).toBe(true)
    await workspace.recording.uploadRecording()
    expect(calls('POST', '/recordings')).toHaveLength(0)
    expect(wrapper!.text()).toContain('Saves original and labeled transcript versions')

    await useRouter().push('/campaigns/c1/sessions/s1/transcription')
    await flushPromises()
    expect(seen.every(value => value === workspace)).toBe(true)
    workspace.automation.form.applySessionDetails = false
    await button('Continue automation').trigger('click')
    await flushPromises()
    expect(calls('POST', '/automation')[0]![1].body).toMatchObject({
      start: 'transcript', summarize: true, generateSuggestions: true, applySessionDetails: false,
    })
    expect(wrapper!.text()).toContain('Automation running: Generating summary')
  })

  it('captures upload options, blocks continuation during upload, and reconciles a lost start response', async () => {
    hasTranscript = true
    const workspace = await open('/campaigns/c1/sessions/s1/recordings')
    workspace.automation.form.enabled = true
    workspace.recording.selectedFile = new File(['audio'], 'session.mp3')
    let release!: () => void
    uploadWait = new Promise<void>(resolve => { release = resolve })
    loseStartResponse = true
    await nextTick()
    await button('Upload recording').trigger('click')
    await flushPromises()
    await useRouter().push('/campaigns/c1/sessions/s1/transcription')
    await flushPromises()
    expect((button('Continue automation').element as HTMLButtonElement).disabled).toBe(true)
    workspace.automation.form.generateSuggestions = false
    release()
    await flushPromises()
    expect(calls('POST', '/recordings')).toHaveLength(1)
    expect(calls('POST', '/automation')).toHaveLength(1)
    expect(calls('POST', '/automation')[0]![1].body).toMatchObject({ generateSuggestions: true, applySessionDetails: true })
    expect(wrapper!.text()).toContain('Automation running: Transcribing recording')
    expect(wrapper!.text()).not.toContain('Lost response')
  })

  it('refreshes session content when returning to a workflow that completed while away', async () => {
    workflow = { id: 'completed', recordingId: 'existing', status: 'COMPLETED', stage: 'SESSION_DETAILS', errorMessage: null }
    await open('/campaigns/c1/sessions/s1/recordings')
    await vi.waitFor(() => expect(wrapper!.text()).toContain('Automation completed'))
    expect(calls('GET', '/s1/workspace').length).toBeGreaterThan(1)
    expect(calls('GET', '/s1/summaries/jobs').length).toBeGreaterThan(1)
  })
})
