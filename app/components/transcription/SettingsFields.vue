<script setup lang="ts">
import type { TranscriptionFormat, TranscriptionSettings } from '~/composables/useTranscriptionSettings'

const props = defineProps<{
  settings: TranscriptionSettings
  /** Automation imports the segmented JSON output, so it cannot be deselected. */
  forceSegmentedJson?: boolean
}>()

// The owner (page or session view model) holds this state; the fields edit it in place.
const settings = computed(() => props.settings)
const form = computed(() => props.settings.form)
const id = useId()
onMounted(() => props.settings.loadGlossary())

const formatOptions: Array<{ value: TranscriptionFormat, label: string }> = [
  { value: 'txt', label: 'TXT' }, { value: 'srt', label: 'SRT' }, { value: 'docx', label: 'DOCX' },
  { value: 'pdf', label: 'PDF' }, { value: 'html', label: 'HTML' }, { value: 'segmented_json', label: 'Segmented JSON' },
]
const glossaryTypeOptions = [
  { label: 'PCs', value: 'PC' }, { label: 'NPCs', value: 'NPC' },
  { label: 'Items', value: 'ITEM' }, { label: 'Locations', value: 'LOCATION' },
]
</script>

<template>
  <div class="space-y-4">
    <div class="grid gap-4 sm:grid-cols-2">
      <UFormField label="Number formatting" name="numbersFormat">
        <USelect
          v-model="form.numbersFormat"
          :items="[
            { label: 'Automatic', value: 'auto' },
            { label: 'Digits (42)', value: 'digits' },
            { label: 'Words (forty-two)', value: 'words' },
          ]"
          class="w-full"
        />
      </UFormField>
      <UFormField label="Primary language" name="languageCode" description="Optional language code, such as en. Leave blank to detect.">
        <UInput v-model="form.languageCode" placeholder="Auto-detect" class="w-full" />
      </UFormField>
      <UFormField label="Secondary languages" name="secondaryLanguageCodes" description="Optional language codes separated by commas, such as es, fr." class="sm:col-span-2">
        <UInput v-model="form.secondaryLanguageCodes" placeholder="es, fr" class="w-full" />
      </UFormField>
    </div>
    <UCheckbox v-model="form.diarize" label="Enable diarization" />
    <div v-if="form.diarize" class="grid gap-4 sm:grid-cols-2">
      <UFormField label="Speaker config" name="speakerConfigMode">
        <USelect
          v-model="form.speakerConfigMode"
          :items="[
            { label: 'Number of speakers', value: 'numSpeakers' },
            { label: 'Diarization threshold', value: 'diarizationThreshold' },
          ]"
          class="w-full"
        />
      </UFormField>
      <UFormField v-if="form.speakerConfigMode === 'numSpeakers'" label="Speakers" name="numSpeakers">
        <UInput v-model="form.numSpeakers" type="number" min="1" max="32" class="w-full" />
      </UFormField>
      <UFormField v-else label="Diarization threshold" name="diarizationThreshold" description="0.1 to 0.4. Higher values usually predict fewer speakers.">
        <UInput v-model="form.diarizationThreshold" type="number" min="0.1" max="0.4" step="0.01" class="w-full" />
      </UFormField>
    </div>
    <UCheckbox v-model="form.tagAudioEvents" label="Tag audio events (laughter, footsteps, etc.)" />
    <UFormField label="Keyterms" name="keyterms" :error="settings.keytermCount > 1000 ? 'Use at most 1,000 terms.' : undefined">
      <UTextarea v-model="form.keyterms" :rows="3" placeholder="Comma or line separated terms to bias the transcript." class="w-full" />
      <template #help>
        {{ settings.keytermCount }} / 1,000 terms. Up to 50 characters and 5 words each.
        Keyterms add 20% to the transcription cost; over 100 terms has a 20-second minimum charge.
      </template>
    </UFormField>
    <fieldset class="space-y-2">
      <legend class="mb-2 text-sm text-muted">Add glossary terms</legend>
      <div class="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)_auto]">
        <USelect v-model="settings.glossaryType" :items="glossaryTypeOptions" aria-label="Glossary type" />
        <USelectMenu
          v-model="settings.selectedGlossaryIds"
          multiple
          value-key="id"
          label-key="label"
          description-key="description"
          :items="settings.glossaryOptions"
          :loading="settings.glossaryPending"
          placeholder="Select glossary entries"
          aria-label="Glossary entries"
        />
        <UButton size="sm" variant="outline" :disabled="!settings.selectedGlossaryIds.length" @click="settings.addSelectedGlossary">
          Add
        </UButton>
      </div>
      <div class="flex flex-wrap gap-2">
        <UButton size="xs" variant="ghost" @click="settings.addGlossaryType">Add all from type</UButton>
        <UButton size="xs" variant="ghost" @click="settings.addAllGlossary">Add all glossary items</UButton>
      </div>
      <p v-if="settings.glossaryError" class="text-sm text-error">Unable to load glossary entries.</p>
    </fieldset>
    <fieldset>
      <legend class="mb-2 text-sm text-muted">Formats</legend>
      <div class="grid gap-2 sm:grid-cols-2">
        <UCheckbox
          v-for="format in formatOptions"
          :id="`${id}-${format.value}`"
          :key="format.value"
          :label="format.label"
          :disabled="forceSegmentedJson && format.value === 'segmented_json'"
          :model-value="(forceSegmentedJson && format.value === 'segmented_json') || form.formats[format.value]"
          @update:model-value="form.formats[format.value] = $event === true"
        />
      </div>
    </fieldset>
  </div>
</template>
