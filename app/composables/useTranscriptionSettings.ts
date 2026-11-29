import type { Ref } from 'vue'
import { getFirstNameTerm } from '#shared/utils/name'
import { transcriptionStartSchema, type TranscriptionStartInput } from '#shared/schemas/transcription'

type GlossaryType = 'PC' | 'NPC' | 'ITEM' | 'LOCATION'
type GlossaryEntry = { id: string, type: GlossaryType, name: string, aliases?: string | null }
export type TranscriptionFormat = TranscriptionStartInput['formats'][number]

const parseTerms = (value: string) => value.split(/[\n,]/).map(term => term.trim()).filter(Boolean)
const glossaryEntryToKeyterms = (entry: GlossaryEntry) => entry.type === 'PC'
  ? [getFirstNameTerm(entry.name), ...(entry.aliases || '').split(',').map(alias => alias.trim())].filter(Boolean)
  : [entry.name]

/** Transcription request settings shared by the recording page and session automation. */
export function useTranscriptionSettings(campaignId: Ref<string>) {
  const { request } = useApi()
  const form = reactive({
    numSpeakers: '12',
    speakerConfigMode: 'numSpeakers' as 'numSpeakers' | 'diarizationThreshold',
    diarizationThreshold: '0.22',
    diarize: true,
    keyterms: '',
    numbersFormat: 'auto' as 'auto' | 'digits' | 'words',
    languageCode: '',
    secondaryLanguageCodes: '',
    tagAudioEvents: false,
    formats: { txt: true, srt: true, docx: false, pdf: false, html: false, segmented_json: true } as Record<TranscriptionFormat, boolean>,
  })

  const glossaryType = ref<GlossaryType>('PC')
  const selectedGlossaryIds = ref<string[]>([])
  const glossary = useAsyncData(
    () => `transcribe-glossary-${campaignId.value}-${glossaryType.value}`,
    () => request<GlossaryEntry[]>(`/api/campaigns/${campaignId.value}/glossary?type=${glossaryType.value}`),
    { immediate: false, server: false, watch: [glossaryType] },
  )
  watch(glossaryType, () => { selectedGlossaryIds.value = [] })
  /** Called when the fields render so pages that never show them skip the request. */
  const loadGlossary = () => { if (glossary.status.value === 'idle') void glossary.execute() }
  const glossaryOptions = computed(() => (glossary.data.value || []).map(entry => ({
    id: entry.id, label: entry.name, description: entry.aliases || undefined,
  })))

  const keytermCount = computed(() => parseTerms(form.keyterms).length)
  const appendKeyterms = (terms: string[]) => {
    const existing = parseTerms(form.keyterms)
    const seen = new Set(existing.map(term => term.toLowerCase()))
    form.keyterms = [...existing, ...terms.filter(term => !seen.has(term.toLowerCase()))].join('\n')
    selectedGlossaryIds.value = []
  }
  const addSelectedGlossary = () => {
    const ids = new Set(selectedGlossaryIds.value)
    appendKeyterms((glossary.data.value || []).filter(entry => ids.has(entry.id)).flatMap(glossaryEntryToKeyterms))
  }
  const addGlossaryType = () => appendKeyterms((glossary.data.value || []).flatMap(glossaryEntryToKeyterms))
  const addAllGlossary = async () => {
    const types: GlossaryType[] = ['PC', 'NPC', 'ITEM', 'LOCATION']
    const results = await Promise.all(types.map(type =>
      request<GlossaryEntry[]>(`/api/campaigns/${campaignId.value}/glossary?type=${type}`)))
    appendKeyterms(results.flat().flatMap(entry => entry ? glossaryEntryToKeyterms(entry) : []))
  }

  /** Validates the form; `forceSegmentedJson` guarantees an importable transcript output. */
  const buildInput = (options: { forceSegmentedJson?: boolean } = {}):
    { data: TranscriptionStartInput, error?: undefined } | { data?: undefined, error: string } => {
    const formats = (Object.keys(form.formats) as TranscriptionFormat[])
      .filter(format => form.formats[format] || (options.forceSegmentedJson && format === 'segmented_json'))
    if (!formats.length) return { error: 'Select at least one output format.' }
    const bySpeakers = form.diarize && form.speakerConfigMode === 'numSpeakers'
    const byThreshold = form.diarize && form.speakerConfigMode === 'diarizationThreshold'
    const speakerCount = Number(form.numSpeakers)
    if (bySpeakers && (!Number.isInteger(speakerCount) || speakerCount < 1 || speakerCount > 32)) {
      return { error: 'Speakers must be an integer between 1 and 32.' }
    }
    const threshold = Number(form.diarizationThreshold)
    if (byThreshold && (!Number.isFinite(threshold) || threshold < 0.1 || threshold > 0.4)) {
      return { error: 'Diarization threshold must be between 0.1 and 0.4.' }
    }
    const parsed = transcriptionStartSchema.safeParse({
      formats,
      numSpeakers: bySpeakers ? speakerCount : undefined,
      diarizationThreshold: byThreshold ? threshold : undefined,
      keyterms: parseTerms(form.keyterms),
      diarize: form.diarize,
      tagAudioEvents: form.tagAudioEvents,
      numbersFormat: form.numbersFormat === 'auto' ? undefined : form.numbersFormat,
      languageCode: form.languageCode.trim() || undefined,
      secondaryLanguageCodes: parseTerms(form.secondaryLanguageCodes),
    })
    return parsed.success ? { data: parsed.data } : { error: parsed.error.issues[0]?.message || 'Check transcription settings.' }
  }

  return reactive({
    form,
    glossaryType,
    selectedGlossaryIds,
    glossaryOptions,
    glossaryPending: glossary.pending,
    glossaryError: glossary.error,
    keytermCount,
    loadGlossary,
    addSelectedGlossary,
    addGlossaryType,
    addAllGlossary,
    buildInput,
  })
}

export type TranscriptionSettings = ReturnType<typeof useTranscriptionSettings>
