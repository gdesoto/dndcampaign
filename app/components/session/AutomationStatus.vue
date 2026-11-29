<script setup lang="ts">
import type { AlertProps, ButtonProps } from '@nuxt/ui'
import type { SessionAutomation, SessionAutomationStage } from '#shared/types/session-automation'

const props = defineProps<{
  workflow: SessionAutomation | null
  /** Uploaded recording whose automation request failed before the server accepted it. */
  unstartedRecordingId: string
  actionError: string
  loadError: boolean
  starting: boolean
  stopping: boolean
  canAutomate: boolean
  hasTranscript: boolean
  stepPath: (step: 'recordings' | 'transcription' | 'summary' | 'suggestions') => string
}>()

const emit = defineEmits<{
  stop: []
  retry: [recordingId: string]
  reload: []
}>()

const stageLabels: Record<SessionAutomationStage, string> = {
  TRANSCRIPTION: 'Transcribing recording',
  TRANSCRIPT: 'Importing transcript',
  SUMMARY: 'Generating summary',
  SUGGESTIONS: 'Generating suggestions',
  SESSION_DETAILS: 'Applying session title and notes',
}
const dismissedId = ref('')

const alert = computed<AlertProps | null>(() => {
  const workflow = props.workflow
  const busy = props.starting || props.stopping
  const actions: ButtonProps[] = []
  // Only the unsent request keeps its validated settings in this view; persisted runs are reconfigured explicitly.
  const retryRecordingId = props.unstartedRecordingId
  if (props.canAutomate && retryRecordingId && workflow?.status !== 'RUNNING') {
    actions.push({ label: 'Retry automation', icon: 'i-lucide-rotate-ccw', loading: props.starting, disabled: busy, onClick: () => emit('retry', retryRecordingId) })
  }

  if (props.actionError && workflow?.status !== 'RUNNING') {
    return {
      color: 'error', icon: 'i-lucide-circle-alert', title: props.unstartedRecordingId ? 'Recording uploaded; automation start could not be confirmed' : 'Automation request failed',
      description: props.actionError, actions,
    }
  }
  if (!workflow) {
    return props.loadError
      ? { color: 'warning', icon: 'i-lucide-wifi-off', description: 'Unable to load automation status.', actions: [{ label: 'Retry', onClick: () => emit('reload') }] }
      : null
  }
  if (workflow.id === dismissedId.value) return null
  const stage = stageLabels[workflow.stage]

  if (workflow.status === 'RUNNING') {
    return {
      color: 'info', icon: 'i-lucide-loader-circle', ui: { icon: 'animate-spin' }, title: `Automation running: ${stage}`,
      description: 'Progress continues if you leave. Stopping skips later steps; a provider request already sent may still finish for manual review.',
      actions: props.canAutomate ? [{ label: 'Stop automation', icon: 'i-lucide-square', color: 'neutral', variant: 'outline', loading: props.stopping, disabled: busy, onClick: () => emit('stop') }] : [],
    }
  }
  if (workflow.status === 'FAILED') {
    const transcribing = workflow.stage === 'TRANSCRIPTION' || workflow.stage === 'TRANSCRIPT'
    if (props.canAutomate && transcribing) {
      actions.push({ label: 'Review recording settings', icon: 'i-lucide-settings-2', to: props.stepPath('recordings') })
    } else if (props.canAutomate && props.hasTranscript) {
      actions.push({ label: 'Continue from transcript', icon: 'i-lucide-play', to: props.stepPath('transcription') })
    }
    return {
      color: 'error', icon: 'i-lucide-circle-x', title: `Automation stopped: ${stage}`,
      description: workflow.errorMessage || 'The workflow did not finish.', actions, close: true,
    }
  }
  if (workflow.stage === 'TRANSCRIPTION' || workflow.stage === 'TRANSCRIPT') {
    return {
      color: 'info', icon: 'i-lucide-scroll-text', title: 'Transcript ready',
      description: 'Review or edit it, then continue automation when you are ready.',
      actions: [{ label: 'Review transcript', icon: 'i-lucide-scroll-text', to: props.stepPath('transcription') }], close: true,
    }
  }
  return {
    color: 'success', icon: 'i-lucide-circle-check', title: 'Automation completed',
    description: workflow.stage === 'SUMMARY' ? 'The summary was applied.' : 'Review the remaining suggestions.',
    actions: [{ label: workflow.stage === 'SUMMARY' ? 'Open summary' : 'Review suggestions', to: props.stepPath(workflow.stage === 'SUMMARY' ? 'summary' : 'suggestions') }],
    close: true,
  }
})
</script>

<template>
  <div aria-live="polite">
    <UAlert v-if="alert" v-bind="alert" variant="subtle" @update:open="dismissedId = workflow?.id || ''" />
    <p v-if="workflow?.status === 'RUNNING' && actionError" class="mt-2 text-sm text-error">{{ actionError }}</p>
    <p v-if="workflow?.status === 'RUNNING' && loadError" class="mt-2 text-sm text-muted">Unable to refresh progress. Retrying automatically.</p>
  </div>
</template>
