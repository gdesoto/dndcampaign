<script setup lang="ts">
import type { RecordAction } from '~/types/actions'
type RecordingItem = {
  id: string
  kind: 'AUDIO' | 'VIDEO'
  filename: string
  mimeType: string
  byteSize: number
  createdAt: string
  vttArtifactId?: string | null
}

const props = defineProps<{
  deleteRecording?: (recordingId: string) => Promise<unknown>
  /** Starts automation for an existing recording with the configured options. */
  automateRecording?: (recordingId: string) => Promise<unknown>
  workflowMode: boolean
  to?: string
  canManageRecordings?: boolean
  campaignId: string
  recordings: RecordingItem[] | null | undefined
  selectedFile: File | null
  selectedKind: 'AUDIO' | 'VIDEO'
  isUploading: boolean
  /** Blocks a new upload while its follow-up automation is busy. */
  uploadDisabled?: boolean
  uploadError: string
  playbackError: string
  deleteError?: string
  deletingRecordingId?: string
  loadingRecordingId: string
  playingRecordingId: string
}>()

const emit = defineEmits<{
  'update:selectedFile': [value: File | null]
  'update:selectedKind': [value: 'AUDIO' | 'VIDEO']
  'upload-recording': []
  'play-recording': [recordingId: string]
  'open-player': []
}>()

const selectedFileModel = computed({
  get: () => props.selectedFile,
  set: (value: File | null | undefined) => emit('update:selectedFile', value ?? null),
})

const selectedKindModel = computed({
  get: () => props.selectedKind,
  set: (value: 'AUDIO' | 'VIDEO') => emit('update:selectedKind', value),
})
const { formatBytes } = useFormatBytes()
const recordingActions = (recording: RecordingItem): RecordAction[] => [
  { label: 'Open', icon: 'i-lucide-arrow-up-right', to: `/campaigns/${props.campaignId}/recordings/${recording.id}` },
  ...(props.automateRecording ? [{ label: 'Run automation', icon: 'i-lucide-workflow', action: () => props.automateRecording!(recording.id), confirmation: { message: `Transcribe "${recording.filename}" and run the selected steps? This sends a new provider request.`, label: 'Run automation' } }] : []),
  ...(props.workflowMode ? [{ label: 'Transcribe', icon: 'i-lucide-file-text', to: `/campaigns/${props.campaignId}/recordings/${recording.id}?transcribe=1` }] : []),
  ...(props.canManageRecordings && props.deleteRecording ? [{ label: 'Delete', icon: 'i-lucide-trash-2', destructive: true, action: () => props.deleteRecording!(recording.id), confirmation: { message: `Delete recording "${recording.filename}"? This permanently removes its file.` } }] : []),
]

</script>

<template>
  <UCard>
    <template #header>
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class=" type-section">Recordings</h2>
          <p class="text-sm text-muted">
            {{ workflowMode ? 'Upload and review session media.' : 'Playback available media.' }}
          </p>
        </div>
        <SessionStepLinkButton
          v-if="to"
          step="recordings"
          :to="to"
        />
      </div>
    </template>

    <div class="space-y-4">
      <div v-if="workflowMode && canManageRecordings" class="space-y-4 rounded-lg bg-accented/40 p-4">
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField label="File" name="selectedFile">
            <SharedFilePicker
              v-model="selectedFileModel"
              :disabled="isUploading || Boolean(deletingRecordingId)"
              accept="audio/*,video/*"
              label="Select recording"
            />
          </UFormField>
          <UFormField label="Media type" name="selectedKind">
            <USelect
              v-model="selectedKindModel"
              :disabled="isUploading || Boolean(deletingRecordingId)"
              :items="[
                { label: 'Audio', value: 'AUDIO' },
                { label: 'Video', value: 'VIDEO' },
              ]"
            />
          </UFormField>
        </div>

        <slot name="upload-options" />

        <div class="flex flex-wrap items-center gap-3">
          <UButton color="primary" variant="solid" icon="i-lucide-upload" :disabled="!selectedFile || Boolean(deletingRecordingId) || uploadDisabled" :loading="isUploading" @click="emit('upload-recording')">Upload recording</UButton>
          <span v-if="isUploading" class="text-xs text-muted">Uploading...</span>
          <p v-if="uploadError" class="text-sm text-error">{{ uploadError }}</p>
        </div>
      </div>

      <p v-if="playbackError" class="text-sm text-error">{{ playbackError }}</p>
      <p v-if="deleteError" class="text-sm text-error">{{ deleteError }}</p>

      <div v-if="recordings?.length" class="space-y-3">
        <div
          v-for="recording in recordings"
          :key="recording.id"
          class="border-b border-default py-4 last:border-b-0"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0 flex-1">
              <NuxtLink :to="`/campaigns/${campaignId}/recordings/${recording.id}`" class="type-record text-highlighted wrap-anywhere">{{ recording.filename }}</NuxtLink>
              <p class="text-xs text-muted">
                {{ recording.kind }} - {{ formatBytes(recording.byteSize) }} - {{ formatDateTime(recording.createdAt) }}
              </p>
            </div>
            <div class="flex flex-wrap gap-2">
              <UButton
                size="sm"
                icon="i-lucide-play"
                variant="outline"
                :loading="loadingRecordingId === recording.id"
                :disabled="deletingRecordingId === recording.id"
                @click="emit('play-recording', recording.id)"
              >
                Play
              </UButton>
              <SharedActionMenu :name="recording.filename" :items="recordingActions(recording)" :disabled="isUploading || Boolean(deletingRecordingId) || loadingRecordingId === recording.id" />
            </div>
          </div>

          <div
            v-if="playingRecordingId === recording.id"
            class="mt-3 flex items-center justify-between gap-3 text-xs text-muted"
          >
            <span>Playing in the global player.</span>
            <UButton size="xs" variant="ghost" @click="emit('open-player')">
              Open player
            </UButton>
          </div>
        </div>
      </div>

      <p v-else class="text-sm text-muted">No recordings yet.</p>
    </div>
  </UCard>
</template>
