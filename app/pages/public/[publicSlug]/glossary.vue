<script setup lang="ts">
const { publicSlug, publicCampaign } = await usePublicCampaignPageContext()

const {
  data: glossary,
  pending,
  error,
  refresh,
} = await useAsyncData(
  () => `public-campaign-glossary-${publicSlug.value}`,
  () => publicCampaign.getGlossary(publicSlug.value)
)

const search = ref('')
const glossaryFilter = ref<'ALL' | 'PC' | 'NPC' | 'ITEM' | 'LOCATION'>('ALL')

const typeLabels: Record<string, string> = { PC: 'PC', NPC: 'NPC', ITEM: 'Item', LOCATION: 'Location' }
const glossaryFilterOptions = [
  { label: 'All', value: 'ALL' },
  ...Object.entries(typeLabels).map(([value, label]) => ({ label, value })),
]

const isFiltered = computed(() => Boolean(search.value.trim()) || glossaryFilter.value !== 'ALL')
const filteredGlossary = computed(() => {
  const term = search.value.trim().toLowerCase()
  return (glossary.value || []).filter(entry =>
    (glossaryFilter.value === 'ALL' || entry.type === glossaryFilter.value)
    && (!term || [entry.name, entry.aliases, entry.description].some(text => text?.toLowerCase().includes(term))),
  )
})

const clearFilters = () => {
  search.value = ''
  glossaryFilter.value = 'ALL'
}
</script>

<template>
  <div class="min-w-0 space-y-4">
    <CampaignPageHeader title="Glossary" :count="glossary ? filteredGlossary.length : undefined" />
    <UCard class="bg-muted">
      <SharedFilterToolbar label="Filter glossary">
        <UFormField label="Search glossary" name="glossarySearch">
          <UInput v-model="search" placeholder="Name, alias, or description" icon="i-lucide-search" class="w-full" />
        </UFormField>
        <UFormField label="Type" name="glossaryType">
          <USelect v-model="glossaryFilter" :items="glossaryFilterOptions" class="w-full" />
        </UFormField>
      </SharedFilterToolbar>
    </UCard>
    <SharedResourceState
      :pending="pending"
      :error="error"
      :has-data="Boolean(glossary)"
      :empty="!filteredGlossary.length"
      :no-matches="Boolean(glossary?.length) && isFiltered"
      error-message="Unable to load the glossary."
      empty-message="No glossary entries shared yet."
      @retry="refresh"
      @clear="clearFilters"
    >
      <SharedListItemCard
        v-for="entry in filteredGlossary"
        :key="`${entry.type}-${entry.name}`"
      >
        <div class="flex flex-wrap items-center gap-2">
          <p class="type-record break-words">{{ entry.name }}</p>
          <UBadge variant="subtle">{{ typeLabels[entry.type] || entry.type }}</UBadge>
        </div>
        <p v-if="entry.aliases" class="text-xs text-muted">Aliases: {{ entry.aliases }}</p>
        <p class="mt-1 text-xs whitespace-pre-line text-muted">{{ entry.description }}</p>
      </SharedListItemCard>
    </SharedResourceState>
  </div>
</template>
