<script setup lang="ts">
import type { RecordAction } from '~/types/actions'
import type { CampaignAccess } from '#shared/types/campaign-workflow'
import { artifactStreamUrl } from '~/utils/artifact'

definePageMeta({ layout: 'dashboard' })

type RecordingDetail = {
  id: string
  sessionId: string
  kind: 'AUDIO' | 'VIDEO'
  filename: string
  mimeType: string
  byteSize: number
  durationSeconds?: number | null
  artifactId: string
  vttArtifactId?: string | null
  createdAt: string
}

type DocumentVersion = {
  content: string
}

type DocumentDetail = {
  id: string
  currentVersion?: DocumentVersion | null
}

type ArtifactDetail = {
  id: string
  storageKey: string
  mimeType?: string
  byteSize?: number
  createdAt: string
}

type SessionRecording = {
  id: string
  kind: 'AUDIO' | 'VIDEO'
  filename: string
  createdAt: string
}

type TranscriptionArtifact = {
  id: string
  format: 'TXT' | 'SRT' | 'DOCX' | 'PDF' | 'HTML' | 'SEGMENTED_JSON'
  artifact: ArtifactDetail
}

type TranscriptionJob = {
  id: string
  status: string
  externalJobId?: string | null
  requestedFormats: string[]
  tagAudioEvents?: boolean
  errorMessage?: string | null
  createdAt: string
  completedAt?: string | null
  artifacts: TranscriptionArtifact[]
}

const route = useRoute()
const campaignId = computed(() => route.params.campaignId as string)
const recordingId = computed(() => route.params.recordingId as string)
const { request } = useApi()
const player = useMediaPlayer()
const campaignAccess = inject(
  'campaignAccess',
  computed(() => undefined as CampaignAccess | undefined)
)
const can = (permission: CampaignAccess['permissions'][number]) => Boolean(campaignAccess.value?.permissions.includes(permission))
const canManageRecording = computed(() => can('recording.upload'))
const canTranscribe = computed(() => can('recording.transcribe'))
const canEditDocument = computed(() => can('document.edit'))

const { data: recording, pending, refresh, error } = await useAsyncData(
  () => `recording-${recordingId.value}`,
  () => request<RecordingDetail>(`/api/recordings/${recordingId.value}`)
)

const { data: transcriptDoc, refresh: refreshTranscript } = await useAsyncData(
  () => `recording-transcript-${recordingId.value}`,
  async () => {
    if (!recording.value?.sessionId) return null
    return request<DocumentDetail | null>(
      `/api/sessions/${recording.value.sessionId}/documents?type=TRANSCRIPT`
    )
  },
  { watch: [recording] }
)

const { data: sessionRecordings } = await useAsyncData(
  () => `session-recordings-${recordingId.value}`,
  async () => {
    if (!recording.value?.sessionId) return []
    return request<SessionRecording[]>(
      `/api/sessions/${recording.value.sessionId}/recordings`
    )
  },
  { watch: [recording] }
)

const videoOptions = computed(() =>
  (sessionRecordings.value || [])
    .filter((item) => item.kind === 'VIDEO')
    .map((item) => ({
      label: item.filename,
      value: item.id,
    }))
)

const vttUrl = computed(() =>
  recording.value?.vttArtifactId
    ? artifactStreamUrl(recording.value.vttArtifactId)
    : ''
)
const vttFileName = computed(() => {
  const key = vttArtifact.value?.storageKey
  if (!key) return ''
  const parts = key.split('/')
  return parts[parts.length - 1] || key
})
const vttFile = ref<File | null>(null)
const vttUploading = ref(false)
const vttError = ref('')
const transcriptAttachLoading = ref(false)
const transcriptAttachError = ref('')
const detachLoading = ref(false)
const detachError = ref('')
const recordingDeleteLoading = ref(false)
const recordingDeleteError = ref('')
const artifactDeleteError = ref('')
const artifactDeleteLoadingById = reactive<Record<string, boolean>>({})
const transcribeModalOpen = ref(false)
const transcribeLoading = ref(false)
const transcribeError = ref('')
const transcribeActionError = ref('')
const importModalOpen = ref(false)
const importTranscriptionId = ref('')
const importLoading = ref(false)
const importError = ref('')
const selectedVideoByArtifact = reactive<Record<string, string>>({})

const transcription = useTranscriptionSettings(campaignId)

const uploadVtt = async () => {
  if (!vttFile.value) return
  vttError.value = ''
  vttUploading.value = true
  try {
    const formData = new FormData()
    formData.append('file', vttFile.value)
    await request(`/api/recordings/${recordingId.value}/captions`, {
      method: 'POST',
      body: formData,
    })
    vttFile.value = null
    await refresh()
    await refreshVttHistory()
  } catch (error) {
    vttError.value =
      (error as Error & { message?: string }).message || 'Unable to upload subtitles.'
  } finally {
    vttUploading.value = false
  }
}

const attachFromTranscript = async () => {
  transcriptAttachError.value = ''
  transcriptAttachLoading.value = true
  try {
    await request(`/api/recordings/${recordingId.value}/captions`, {
      method: 'POST',
      body: { mode: 'from-transcript' },
    })
    await refresh()
    await refreshVttHistory()
  } catch (error) {
    transcriptAttachError.value =
      (error as Error & { message?: string }).message || 'Unable to attach transcript.'
  } finally {
    transcriptAttachLoading.value = false
  }
}

const { data: vttArtifact } = await useAsyncData(
  () => `recording-vtt-${recordingId.value}`,
  async () => {
    if (!recording.value?.vttArtifactId) return null
    return request<ArtifactDetail>(`/api/artifacts/${recording.value.vttArtifactId}`)
  },
  { watch: [recording] }
)

const { data: vttHistory, refresh: refreshVttHistory } = await useAsyncData(
  () => `recording-vtt-history-${recordingId.value}`,
  async () => {
    if (!recording.value) return []
    return request<ArtifactDetail[]>(`/api/recordings/${recordingId.value}/vtt/history`)
  },
  { watch: [recording] }
)

const { data: transcriptionJobs, refresh: refreshTranscriptions } = await useAsyncData(
  () => `recording-transcriptions-${recordingId.value}`,
  async () => {
    if (!recording.value) return []
    return request<TranscriptionJob[]>(`/api/recordings/${recordingId.value}/transcriptions`)
  },
  { watch: [recording] }
)

watch(
  () => [transcriptionJobs.value, videoOptions.value],
  () => {
    if (!transcriptionJobs.value?.length || !videoOptions.value.length) return
    for (const job of transcriptionJobs.value) {
      for (const artifact of job.artifacts || []) {
        if (
          artifact.format === 'SRT' &&
          !selectedVideoByArtifact[artifact.artifact.id]
        ) {
          const firstVideo = videoOptions.value[0]
          if (firstVideo) {
            selectedVideoByArtifact[artifact.artifact.id] = firstVideo.value
          }
        }
      }
    }
  },
  { immediate: true }
)

watch(
  () => route.query.transcribe,
  (value) => {
    if (value && canTranscribe.value) {
      transcribeModalOpen.value = true
    }
  },
  { immediate: true }
)

const detachSubtitles = async () => {
  if (!recording.value?.vttArtifactId) return
  detachError.value = ''
  detachLoading.value = true
  try {
    await request(`/api/recordings/${recordingId.value}/captions`, {
      method: 'DELETE',
    })
    await refresh()
    await refreshVttHistory()
  } catch (error) {
    detachError.value =
      (error as Error & { message?: string }).message || 'Unable to detach subtitles.'
  } finally {
    detachLoading.value = false
  }
}

const deleteRecording = async () => {
  if (!recording.value) return
  recordingDeleteError.value = ''
  recordingDeleteLoading.value = true
  const sessionId = recording.value.sessionId
  try {
    await request(`/api/recordings/${recordingId.value}`, {
      method: 'DELETE',
    })
    await navigateTo(`/campaigns/${campaignId.value}/sessions/${sessionId}`)
  } catch (error) {
    recordingDeleteError.value =
      (error as Error & { message?: string }).message || 'Unable to delete recording.'
  } finally {
    recordingDeleteLoading.value = false
  }
}

const deleteRecordingWithClose = async (close: () => void) => {
  await deleteRecording()
  if (!recordingDeleteError.value) {
    close()
  }
}

const detachSubtitlesWithClose = async (close: () => void) => {
  await detachSubtitles()
  if (!detachError.value) {
    close()
  }
}

const deleteTranscriptionArtifact = async (jobId: string, artifactId: string) => {
  artifactDeleteError.value = ''
  artifactDeleteLoadingById[artifactId] = true
  try {
    await request(`/api/transcriptions/${jobId}/artifacts/${artifactId}`, {
      method: 'DELETE',
    })
    await refreshTranscriptions()
  } catch (error) {
    artifactDeleteError.value =
      (error as Error & { message?: string }).message || 'Unable to delete artifact.'
    throw error
  } finally {
    artifactDeleteLoadingById[artifactId] = false
  }
}

const startTranscription = async () => {
  if (transcribeLoading.value) return
  if (!recording.value) return
  transcribeError.value = ''
  transcribeLoading.value = true
  try {
    const parsed = transcription.buildInput()
    if (parsed.error) {
      transcribeError.value = parsed.error
      return
    }
    await request(`/api/recordings/${recordingId.value}/transcriptions`, {
      method: 'POST',
      body: {
        mode: 'transcribe',
        ...parsed.data,
      },
    })
    await refreshTranscriptions()
    transcribeModalOpen.value = false
  } catch (error) {
    transcribeError.value =
      (error as Error & { message?: string }).message || 'Unable to start transcription.'
  } finally {
    transcribeLoading.value = false
  }
}

const importTranscription = async () => {
  if (!recording.value) return
  importError.value = ''
  importLoading.value = true
  try {
    const transcriptionId = importTranscriptionId.value.trim()
    if (!transcriptionId) {
      importError.value = 'Provide a transcription ID.'
      return
    }
    await request(`/api/recordings/${recordingId.value}/transcriptions`, {
      method: 'POST',
      body: { mode: 'import', transcriptionId },
    })
    await refreshTranscriptions()
    importTranscriptionId.value = ''
    importModalOpen.value = false
  } catch (error) {
    importError.value =
      (error as Error & { message?: string }).message || 'Unable to import transcription.'
  } finally {
    importLoading.value = false
  }
}

const fetchTranscription = async (jobId: string) => {
  transcribeActionError.value = ''
  try {
    await request(`/api/transcriptions/${jobId}`, {
      method: 'PATCH',
      body: { action: 'fetch' },
    })
    await refreshTranscriptions()
  } catch (error) {
    transcribeActionError.value =
      (error as Error & { message?: string }).message || 'Unable to fetch transcription.'
  }
}

const applyTranscript = async (jobId: string, artifactId: string) => {
  transcribeActionError.value = ''
  try {
    await request(`/api/transcriptions/${jobId}`, {
      method: 'PATCH',
      body: { action: 'apply-transcript', artifactId },
    })
    await refreshTranscript()
  } catch (error) {
    transcribeActionError.value =
      (error as Error & { message?: string }).message || 'Unable to apply transcript.'
  }
}

const attachSubtitlesFromArtifact = async (jobId: string, artifactId: string) => {
  transcribeActionError.value = ''
  try {
    const recordingId = selectedVideoByArtifact[artifactId]
    await request(`/api/transcriptions/${jobId}`, {
      method: 'PATCH',
      body: { action: 'attach-vtt', artifactId, recordingId },
    })
    await refresh()
    await refreshVttHistory()
  } catch (error) {
    transcribeActionError.value =
      (error as Error & { message?: string }).message || 'Unable to attach subtitles.'
  }
}

const startPlayback = async () => {
  const current = recording.value
  if (!current || current.id !== recordingId.value) return
  await player.playSource(
    {
      id: current.id,
      title: current.filename,
      subtitle: current.kind,
      kind: current.kind,
      src: artifactStreamUrl(current.artifactId),
      vttUrl: vttUrl.value || undefined,
    },
    { presentation: 'page' }
  )
}

const { formatBytes } = useFormatBytes()
const artifactActions = (jobId: string, artifact: TranscriptionArtifact): RecordAction[] => [
  { label: 'Download', icon: 'i-lucide-download', to: `/api/artifacts/${artifact.artifact.id}/stream?download`, target: '_blank' },
  ...(canTranscribe.value ? [{ label: 'Delete output', icon: 'i-lucide-trash-2', destructive: true, action: () => deleteTranscriptionArtifact(jobId, artifact.artifact.id), confirmation: { message: `Delete this ${artifact.format} transcription output file? This cannot be undone.` } }] : []),
]
</script>

<template>
  <CampaignTemplatesDetail
    :title="recording?.filename || 'Recording detail'"
    :description="recording ? `${recording.kind} recording • ${formatBytes(recording.byteSize)}` : 'Recording detail and transcription workflow.'"
  >
    <template #actions>
      <UButton variant="outline" :to="`/campaigns/${campaignId}/sessions`">
        All sessions
      </UButton>
      <SharedConfirmActionPopover
        v-if="canManageRecording && recording"
        message="Delete this recording and all related transcription files?"
        confirm-label="Delete recording"
        confirm-icon="i-lucide-trash-2"
        content-class="w-72 p-3"
        :confirm-loading="recordingDeleteLoading"
        @confirm="({ close }) => deleteRecordingWithClose(close)"
      >
        <template #trigger>
          <UButton
            color="error"
            variant="outline"
            :loading="recordingDeleteLoading"
          >
            Delete recording
          </UButton>
        </template>
      </SharedConfirmActionPopover>
    </template>

      <div v-if="pending" class="grid gap-4">
        <UCard  class="h-32 animate-pulse" />
        <UCard  class="h-52 animate-pulse" />
      </div>

      <UCard v-else-if="error" class="text-center">
        <p class="text-sm text-error">Unable to load this recording.</p>
        <UButton class="mt-4" variant="outline" @click="() => refresh()">Try again</UButton>
      </UCard>

      <div v-else-if="recording" class="space-y-6">
        <UAlert
          v-if="recordingDeleteError"
          color="error"
          variant="subtle"
          :description="recordingDeleteError"
        />

        <UCard >
          <template #header>
            <div>
              <h2 class=" type-section">Playback</h2>
              <p class="text-sm text-muted">
                Streamed directly from storage.
              </p>
            </div>
          </template>
          <div class="space-y-4">
            <div class="space-y-3">
              <UButton size="sm" variant="outline" @click="startPlayback">
                Play in page player
              </UButton>
              <MediaPlayerDock :source-id="recording?.id" dock-id="recording-player-dock" mode="page" />
            </div>
          </div>
        </UCard>

        <UCard>
          <template #header>
            <div class="flex items-start justify-between gap-4">
              <div>
                <h2 class=" type-section">Transcription</h2>
                <p class="text-sm text-muted">
                  Start a speech-to-text job and review outputs.
                </p>
              </div>
              <div v-if="canTranscribe" class="flex flex-wrap items-center gap-2">
                 <UButton size="sm" variant="outline" @click="() => { importModalOpen = true }">
                  Import transcription
                </UButton>
                 <UButton size="sm" variant="outline" @click="() => { transcribeModalOpen = true }">
                  Start transcription
                </UButton>
              </div>
            </div>
          </template>
          <div class="space-y-3">
            <div
              v-for="job in transcriptionJobs"
              :key="job.id"
              class="rounded-lg border border-default bg-elevated/30 p-4 text-sm"
            >
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p class="font-semibold">Status: {{ job.status }}</p>
                  <p class="text-xs text-muted">
                    {{ formatDateTime(job.createdAt) }}
                  </p>
                </div>
                <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span>Formats: {{ job.requestedFormats?.join(', ') || '—' }}</span>
                  <span>Audio events: {{ job.tagAudioEvents ? 'on' : 'off' }}</span>
                  <UButton
                    v-if="canTranscribe && job.externalJobId && job.status !== 'COMPLETED'"
                    size="xs"
                    variant="ghost"
                    @click="fetchTranscription(job.id)"
                  >
                    Fetch from ElevenLabs
                  </UButton>
                </div>
              </div>
              <div v-if="job.artifacts?.length" class="mt-3 space-y-2">
                <div
                  v-for="artifact in job.artifacts"
                  :key="artifact.id"
                  class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-default bg-default/40 px-3 py-2"
                >
                  <div>
                    <p class="text-xs uppercase tracking-[0.08em] text-muted">
                      {{ artifact.format }}
                    </p>
                    <p class="text-xs text-muted">
                      {{ formatDateTime(artifact.artifact.createdAt) }}
                    </p>
                  </div>
                  <div class="flex flex-wrap gap-2">
                    <UButton
                      v-if="canEditDocument && (artifact.format === 'TXT' || artifact.format === 'SEGMENTED_JSON')"
                      size="xs"
                      variant="outline"
                      @click="applyTranscript(job.id, artifact.artifact.id)"
                    >
                      Use as transcript
                    </UButton>
                    <UButton
                      v-if="canEditDocument && artifact.format === 'SRT'"
                      size="xs"
                      variant="outline"
                      :disabled="!selectedVideoByArtifact[artifact.artifact.id]"
                      @click="attachSubtitlesFromArtifact(job.id, artifact.artifact.id)"
                    >
                      Attach subtitles
                    </UButton>
                    <USelect
                      v-if="canEditDocument && artifact.format === 'SRT'"
                      v-model="selectedVideoByArtifact[artifact.artifact.id]"
                      size="xs"
                      :items="videoOptions"
                      placeholder="Select video"
                    />
                    <SharedActionMenu :name="`${artifact.format} output`" :items="artifactActions(job.id, artifact)" :disabled="artifactDeleteLoadingById[artifact.artifact.id]" />
                  </div>
                </div>
              </div>
              <p v-else class="mt-2 text-xs text-muted">Waiting for artifacts.</p>
              <p v-if="job.errorMessage" class="mt-2 text-xs text-error">
                {{ job.errorMessage }}
              </p>
            </div>
            <p v-if="!transcriptionJobs?.length" class="text-sm text-muted">
              No transcription jobs yet.
            </p>
            <p v-if="transcribeActionError" class="text-sm text-error">
              {{ transcribeActionError }}
            </p>
          </div>
        </UCard>

        <UCard
          v-if="recording.kind === 'VIDEO'"
          
        >
          <template #header>
            <div>
              <h2 class=" type-section">Subtitles (VTT)</h2>
              <p class="text-sm text-muted">
                Upload a WebVTT file to display subtitles during playback.
              </p>
            </div>
          </template>
          <div class="space-y-3">
            <SharedFilePicker v-if="canEditDocument" v-model="vttFile" label="Select subtitle file" accept=".vtt,.srt,text/vtt" :disabled="vttUploading" />
            <div class="flex flex-wrap items-center gap-3">
              <UButton v-if="canEditDocument" :disabled="!vttFile" :loading="vttUploading" variant="outline" @click="uploadVtt">
                Upload subtitles
              </UButton>
              <UButton
                v-if="canEditDocument"
                variant="outline"
                :disabled="!transcriptDoc?.currentVersion?.content"
                :loading="transcriptAttachLoading"
                @click="attachFromTranscript"
              >
                Import session transcript
              </UButton>
              <SharedConfirmActionPopover
                v-if="recording?.vttArtifactId && canEditDocument"
                message="Detach and delete the currently attached subtitle file?"
                confirm-label="Detach subtitles"
                confirm-icon="i-lucide-unlink"
                :confirm-loading="detachLoading"
                content-class="w-72 p-3"
                @confirm="({ close }) => detachSubtitlesWithClose(close)"
              >
                <template #trigger>
                  <UButton
                    variant="ghost"
                    color="error"
                    :loading="detachLoading"
                  >
                    Detach subtitles
                  </UButton>
                </template>
              </SharedConfirmActionPopover>
              <span v-if="vttUrl" class="text-xs text-success">Attached</span>
            </div>
            <div
              v-if="vttArtifact"
              class="rounded-md border border-success/30 bg-success/10 px-3 py-2 text-xs text-success"
            >
              Current subtitles: {{ vttFileName }}
            </div>
            <div v-if="vttHistory?.length" class="space-y-2 rounded-md border border-default bg-elevated/30 px-3 py-2 text-xs text-default">
              <p class="text-xs uppercase tracking-[0.08em] text-muted">Subtitle history</p>
              <div
                v-for="item in vttHistory"
                :key="item.id"
                class="flex items-center justify-between gap-2"
              >
                <div>
                  <p class="font-semibold">
                    {{ item.storageKey.split('/').pop() }}
                  </p>
                  <p class="text-xs text-muted">
                    {{ formatDateTime(item.createdAt) }}
                  </p>
                </div>
                <span
                  v-if="item.id === recording?.vttArtifactId"
                  class="rounded-full bg-success/20 px-2 py-0.5 text-xs text-success"
                >
                  In use
                </span>
              </div>
            </div>
            <p v-if="vttError" class="text-sm text-error">{{ vttError }}</p>
            <p v-if="transcriptAttachError" class="text-sm text-error">
              {{ transcriptAttachError }}
            </p>
            <p v-if="detachError" class="text-sm text-error">
              {{ detachError }}
            </p>
            <p v-if="artifactDeleteError" class="text-sm text-error">
              {{ artifactDeleteError }}
            </p>
          </div>
        </UCard>

        <UCard >
          <template #header>
            <div>
              <h2 class=" type-section">Details</h2>
              <p class="text-sm text-muted">Recording metadata.</p>
            </div>
          </template>
          <div class="grid gap-4 text-sm text-default sm:grid-cols-2">
            <div>
              <p class="text-xs uppercase tracking-[0.08em] text-muted">Kind</p>
              <p class="mt-1 font-semibold">{{ recording.kind }}</p>
            </div>
            <div>
              <p class="text-xs uppercase tracking-[0.08em] text-muted">Size</p>
              <p class="mt-1 font-semibold">{{ formatBytes(recording.byteSize) }}</p>
            </div>
            <div>
              <p class="text-xs uppercase tracking-[0.08em] text-muted">Mime type</p>
              <p class="mt-1 font-semibold">{{ recording.mimeType }}</p>
            </div>
            <div>
              <p class="text-xs uppercase tracking-[0.08em] text-muted">Uploaded</p>
              <p class="mt-1 font-semibold">{{ formatDateTime(recording.createdAt) }}</p>
            </div>
          </div>
        </UCard>
      </div>

  <UModal v-model:open="transcribeModalOpen">
      <template #title>
        <span class="sr-only">Start transcription</span>
      </template>
      <template #description>
        <span class="sr-only">Configure the ElevenLabs transcription request.</span>
      </template>
      <template #content>
        <UCard>
          <template #header>
            <div>
              <h2 class=" type-section">Start transcription</h2>
              <p class="text-sm text-muted">
                Transcribe with ElevenLabs Scribe V3.
              </p>
            </div>
          </template>
          <div class="space-y-4">
            <TranscriptionSettingsFields :settings="transcription" />
            <p v-if="transcribeError" class="text-sm text-error">{{ transcribeError }}</p>
          </div>
          <template #footer>
            <div class="flex justify-end gap-3">
               <UButton variant="ghost" color="neutral" @click="() => { transcribeModalOpen = false }">
                Cancel
              </UButton>
              <UButton :loading="transcribeLoading" :disabled="transcription.keytermCount > 1000" @click="startTranscription">
                Start transcription
              </UButton>
            </div>
          </template>
        </UCard>
    </template>
  </UModal>

  <UModal v-model:open="importModalOpen">
    <template #title>
      <span class="sr-only">Import transcription</span>
    </template>
    <template #description>
      <span class="sr-only">Provide an ElevenLabs transcription ID to fetch outputs.</span>
    </template>
    <template #content>
      <UCard>
        <template #header>
          <div>
            <h2 class=" type-section">Import transcription</h2>
            <p class="text-sm text-muted">
              Paste an ElevenLabs transcription ID to fetch its outputs.
            </p>
          </div>
        </template>
        <div class="space-y-4">
          <div>
            <label class="mb-2 block text-sm text-muted" for="field-campaigns--campaignId--recordings--recordingId--vue-5">Transcription ID</label>
            <UInput id="field-campaigns--campaignId--recordings--recordingId--vue-5" v-model="importTranscriptionId" placeholder="e.g. nJn7Iy1UFLm5T0aEpd7L" />
          </div>
          <p v-if="importError" class="text-sm text-error">{{ importError }}</p>
        </div>
        <template #footer>
          <div class="flex justify-end gap-3">
             <UButton variant="ghost" color="neutral" @click="() => { importModalOpen = false }">
              Cancel
            </UButton>
            <UButton :loading="importLoading" @click="importTranscription">
              Import
            </UButton>
          </div>
        </template>
      </UCard>
    </template>
  </UModal>
  </CampaignTemplatesDetail>
</template>


