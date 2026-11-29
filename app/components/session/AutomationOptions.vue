<script setup lang="ts">
import type { useSessionWorkspaceViewModel } from '~/composables/useSessionWorkspaceViewModel'

const props = defineProps<{
  automation: ReturnType<typeof useSessionWorkspaceViewModel>['automation']
  /** `recording` configures a new upload; `transcript` continues from the saved transcript. */
  start: 'recording' | 'transcript'
  hasTranscript: boolean
  hasSummary: boolean
  disabled?: boolean
}>()

// The session view model owns this state so it survives step navigation.
const automation = computed(() => props.automation)
const form = computed(() => props.automation.form)
const fromRecording = computed(() => props.start === 'recording')
const showSteps = computed(() => !fromRecording.value || form.value.enabled)
watch(() => fromRecording.value && form.value.enabled && form.value.speakerMode === 'dm', (show) => {
  if (show) props.automation.loadPlayers()
}, { immediate: true })

const speakerModes = [
  { label: 'DM and players', value: 'dm', description: 'Speaker 0 becomes the DM; everyone else becomes Player.' },
  { label: 'Custom label', value: 'custom', description: 'Speaker 0 gets your exact label; everyone else becomes Player.' },
  { label: 'Keep original labels', value: 'none', description: 'Label speakers yourself, then continue from the transcript.' },
]
</script>

<template>
  <fieldset class="space-y-4" :disabled="disabled">
    <legend class="sr-only">{{ fromRecording ? 'Automation after upload' : 'Continue automation' }}</legend>
    <USwitch
      v-if="fromRecording"
      v-model="form.enabled"
      label="Transcribe automatically"
      description="After upload, or from a recording's menu, import the transcript and run the selected steps."
    />

    <template v-if="showSteps">
      <template v-if="fromRecording">
        <URadioGroup v-model="form.speakerMode" legend="Speaker labels" :items="speakerModes" />
        <UFormField v-if="form.speakerMode === 'dm'" label="Dungeon Master" name="dmName" :hint="automation.speakerLabel ?? undefined">
          <UInputMenu
            v-model="form.dmName"
            :items="automation.dmNameOptions"
            mode="autocomplete"
            placeholder="DM name"
            class="w-full sm:w-80"
          />
        </UFormField>
        <UFormField v-else-if="form.speakerMode === 'custom'" label="Speaker 0 label" name="customLabel" required :error="form.customLabel.trim() ? undefined : 'Enter a speaker label.'">
          <UInput v-model="form.customLabel" placeholder="DM (Alex)" class="w-full sm:w-80" />
        </UFormField>
      </template>

      <fieldset class="space-y-2">
        <legend class="mb-2 text-sm text-muted">Then</legend>
        <UCheckbox
          v-if="fromRecording"
          v-model="form.summarize"
          label="Generate and apply summary"
        />
        <UCheckbox v-else :model-value="true" disabled label="Generate and apply summary" />
        <UCheckbox
          v-model="form.generateSuggestions"
          :disabled="fromRecording && !form.summarize"
          label="Use summary suggestions"
          description="Reuse suggestions returned with the summary. Only request them separately if omitted."
          class="ms-6"
        />
        <UCheckbox
          v-model="form.applySessionDetails"
          :disabled="!form.generateSuggestions"
          label="Apply suggested session title and notes"
          description="Other suggestions stay pending for review."
          class="ms-12"
        />
      </fieldset>

      <UAlert
        v-if="(fromRecording && hasTranscript) || ((!fromRecording || form.summarize) && hasSummary)"
        color="warning"
        variant="subtle"
        icon="i-lucide-history"
        :description="`Saves a new ${[fromRecording && hasTranscript && 'transcript', (!fromRecording || form.summarize) && hasSummary && 'summary'].filter(Boolean).join(' and ')} version; earlier versions stay in history.`"
      />

      <p v-if="fromRecording && automation.validationError && (form.speakerMode !== 'custom' || form.customLabel.trim())" class="text-sm text-error">{{ automation.validationError }}</p>

      <UCollapsible v-if="fromRecording" class="space-y-3">
        <UButton variant="ghost" color="neutral" size="sm" icon="i-lucide-settings-2" trailing-icon="i-lucide-chevron-down">
          Transcription settings
        </UButton>
        <template #content>
          <TranscriptionSettingsFields :settings="automation.transcription" force-segmented-json />
        </template>
      </UCollapsible>
    </template>
  </fieldset>
</template>
