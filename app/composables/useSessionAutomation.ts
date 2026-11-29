import type { Ref } from 'vue'
import { getFirstNameTerm } from '#shared/utils/name'
import { sessionAutomationStartSchema, type SessionAutomationStartCommand } from '#shared/schemas/session-automation'
import type { SessionAutomation } from '#shared/types/session-automation'
import type { SessionDetail } from '#shared/types/session-workflow'

const POLL_MS = 5000
export type SpeakerLabelMode = 'dm' | 'custom' | 'none'

type GlossaryEntry = { id: string, name: string, aliases?: string | null }

/** Session-scoped automation state; constructed once by the session view model. */
export function useSessionAutomation(options: {
  campaignId: Ref<string>
  sessionId: Ref<string>
  session: Ref<SessionDetail | undefined>
  refreshWorkspace: () => Promise<void>
  refreshJobs: () => Promise<void>
}) {
  const { request } = useApi()
  const { sessionId } = options
  const url = () => `/api/sessions/${sessionId.value}/automation`

  // Bumped by every POST/PATCH so a GET that started earlier cannot overwrite a newer state.
  let writes = 0
  const key = () => `session-automation-${sessionId.value}`
  const retained = useRetainedResource<SessionAutomation | null>(key)
  const { data, error: loadError, refresh } = useAsyncData(
    key,
    async (): Promise<SessionAutomation | null> => {
      const startedAt = writes
      const result = await request<SessionAutomation | null>(url())
      if (startedAt !== writes) return data.value ?? null
      retained.seed(result)
      return result
    },
    { default: retained.get, server: false },
  )
  // A failed poll keeps showing the last known state rather than hiding the workflow.
  const workflow = computed({
    get: () => data.value ?? null,
    set: (value: SessionAutomation | null) => { writes++; retained.seed(value); data.value = value },
  })

  const transcription = useTranscriptionSettings(options.campaignId)
  // Same "DM (First)" convention as the transcript editor's speaker presets.
  const defaultDmName = computed(() => getFirstNameTerm(
    options.session.value?.guestDungeonMasterName || options.session.value?.campaign?.dungeonMasterName || ''))
  const form = reactive({
    enabled: false,
    speakerMode: 'dm' as SpeakerLabelMode,
    dmName: defaultDmName.value,
    customLabel: '',
    summarize: true,
    generateSuggestions: true,
    applySessionDetails: true,
  })
  // Fill the inferred DM until the user picks one themselves.
  watch(defaultDmName, (value, previous) => { if (!form.dmName || form.dmName === previous) form.dmName = value })
  // Preserving labels usually means manual labeling first; the user may still opt back in.
  watch(() => form.speakerMode, (mode) => {
    if (mode === 'none') form.summarize = false
  })
  // Each step needs the previous one; clearing a prerequisite clears what depends on it.
  watch(() => form.summarize, (value) => { if (!value) form.generateSuggestions = false })
  watch(() => form.generateSuggestions, (value) => { if (!value) form.applySessionDetails = false })

  const players = useAsyncData(
    () => `session-automation-players-${options.campaignId.value}`,
    () => request<GlossaryEntry[]>(`/api/campaigns/${options.campaignId.value}/glossary?type=PC`),
    { immediate: false, server: false, default: () => [] },
  )
  const loadPlayers = () => {
    if (players.status.value === 'idle') void players.execute()
  }
  // PC glossary aliases hold player names (first alias), as in the transcript editor.
  const dmNameOptions = computed(() => [...new Set([
    defaultDmName.value,
    getFirstNameTerm(options.session.value?.campaign?.dungeonMasterName || ''),
    ...(players.data.value ?? []).map(entry => (entry.aliases || '').split(',')[0]?.trim()),
  ].filter((name): name is string => Boolean(name)))])

  const speakerLabel = computed(() => {
    if (form.speakerMode === 'none') return null
    if (form.speakerMode === 'custom') return form.customLabel.trim() || null
    return form.dmName.trim() ? `DM (${form.dmName.trim()})` : 'DM'
  })

  /** Validates every option against the server contract; call before uploading media. */
  const recordingRequest = (recordingId: string) => {
    if (form.speakerMode === 'custom' && !speakerLabel.value) return { error: 'Enter a speaker label or keep the original labels.' }
    const input = transcription.buildInput({ forceSegmentedJson: true })
    if (!input.data) return { error: input.error }
    return validate({
      start: 'recording', recordingId, transcription: input.data, speakerLabel: speakerLabel.value,
      summarize: form.summarize, generateSuggestions: form.generateSuggestions, applySessionDetails: form.applySessionDetails,
    })
  }
  const validate = (body: unknown) => {
    const parsed = sessionAutomationStartSchema.safeParse(body)
    return parsed.success ? { data: parsed.data } : { error: parsed.error.issues[0]?.message || 'Check automation settings.' }
  }
  const validationError = computed(() => form.enabled ? recordingRequest('pending').error || '' : '')

  const starting = ref(false)
  const stopping = ref(false)
  const actionError = ref('')
  /** Uploaded recording whose automation never started; retry must not re-upload. */
  const unstartedRecordingId = ref('')
  let pendingStart: SessionAutomationStartCommand | null = null

  const prepareRecordingStart = (recordingId: string) => {
    const body = recordingRequest(recordingId)
    return body.data?.start === 'recording' ? { ...body.data, workflowId: crypto.randomUUID(), previousWorkflowId: workflow.value?.id ?? null } : null
  }

  const send = async (command: SessionAutomationStartCommand | null, fallback: string) => {
    if (starting.value || stopping.value) return false
    actionError.value = ''
    if (!command) {
      actionError.value = validationError.value || 'Check automation settings.'
      return false
    }
    pendingStart = command
    starting.value = true
    try {
      workflow.value = await request<SessionAutomation>(url(), { method: 'POST', body: command })
      pendingStart = null
      return true
    } catch (error) {
      actionError.value = (error as Error).message || fallback
      await refresh().catch(() => {})
      if (workflow.value?.id === command.workflowId) {
        pendingStart = null
        actionError.value = ''
        return true
      }
      if (!loadError.value && (workflow.value?.id ?? null) !== command.previousWorkflowId) {
        pendingStart = null
        unstartedRecordingId.value = ''
      }
      return false
    } finally {
      starting.value = false
    }
  }

  /** `uploaded` marks a just-uploaded recording so a failed start can be retried without re-uploading. */
  const startFromRecording = async (recordingId: string, uploaded = false, prepared?: SessionAutomationStartCommand) => {
    if (uploaded) unstartedRecordingId.value = recordingId
    const retry = unstartedRecordingId.value === recordingId && pendingStart?.start === 'recording' && pendingStart.recordingId === recordingId ? pendingStart : null
    const command = prepared?.start === 'recording' ? { ...prepared, recordingId } : retry || prepareRecordingStart(recordingId)
    const started = await send(command, 'Unable to start automation.')
    if (started) unstartedRecordingId.value = ''
    return started
  }

  const resumeFromTranscript = () => send({
    workflowId: crypto.randomUUID(), previousWorkflowId: workflow.value?.id ?? null,
    start: 'transcript', summarize: true,
    generateSuggestions: form.generateSuggestions, applySessionDetails: form.applySessionDetails,
  }, 'Unable to continue automation.')

  const stop = async () => {
    if (stopping.value || workflow.value?.status !== 'RUNNING') return
    actionError.value = ''
    stopping.value = true
    const workflowId = workflow.value.id
    try {
      workflow.value = await request<SessionAutomation>(url(), { method: 'PATCH', body: { action: 'stop', workflowId } })
    } catch (error) {
      actionError.value = (error as Error).message || 'Unable to stop automation.'
      await refresh().catch(() => {})
      if (workflow.value?.id === workflowId && workflow.value.status !== 'RUNNING') actionError.value = ''
    } finally {
      stopping.value = false
    }
  }

  // Poll only while the server reports progress; timers die with the session parent.
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const schedule = () => {
    clearTimeout(timer)
    if (disposed || workflow.value?.status !== 'RUNNING') return
    timer = setTimeout(() => { void refresh().finally(schedule) }, POLL_MS)
  }
  watch(() => workflow.value?.status, schedule, { immediate: true })
  onScopeDispose(() => {
    disposed = true
    clearTimeout(timer)
  })

  // Each server-side transition may have written documents, jobs, or session details.
  watch(() => workflow.value && `${workflow.value.id}:${workflow.value.status}:${workflow.value.stage}`, (value, previous) => {
    if (!value || value === previous || disposed) return
    if (pendingStart?.workflowId === workflow.value?.id) {
      pendingStart = null
      unstartedRecordingId.value = ''
      actionError.value = ''
    } else if (previous && !starting.value && !stopping.value && !unstartedRecordingId.value) {
      actionError.value = ''
    }
    void Promise.allSettled([options.refreshWorkspace(), options.refreshJobs()])
  })

  return {
    workflow,
    loadError,
    refresh,
    transcription,
    form,
    dmNameOptions,
    speakerLabel,
    validationError,
    loadPlayers,
    starting,
    stopping,
    actionError,
    unstartedRecordingId,
    prepareRecordingStart,
    startFromRecording,
    resumeFromTranscript,
    stop,
  }
}
