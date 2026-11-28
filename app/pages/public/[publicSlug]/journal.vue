<script setup lang="ts">
const { route, publicSlug, publicCampaign } = await usePublicCampaignPageContext()
const router = useRouter()
const pageSize = 20

// Filters and page live in the URL so Back, reloads, and shared links keep them.
const queryValue = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
const filters = computed(() => ({
  search: queryValue(route.query.search),
  tag: queryValue(route.query.tag),
  sessionId: queryValue(route.query.session),
  page: Math.max(1, Number.parseInt(queryValue(route.query.page) || '1', 10) || 1),
}))
const withQuery = (changes: Record<string, string | number | undefined>) => ({
  query: { ...route.query, page: undefined, ...changes },
})

const {
  data: response,
  pending,
  error,
  refresh,
} = await useAsyncData(
  () => `public-campaign-journal-${publicSlug.value}-${JSON.stringify(filters.value)}`,
  () => publicCampaign.getJournalEntries(publicSlug.value, { ...filters.value, pageSize })
)

const searchInput = ref(filters.value.search || '')
watch(() => filters.value.search, (value) => { searchInput.value = value || '' })
watch(() => filters.value.page, () => {
  if (import.meta.client) window.scrollTo({ top: 0 })
})

const isFiltered = computed(() => Boolean(filters.value.search || filters.value.tag || filters.value.sessionId))
const sessionFilterLabel = computed(() => {
  const session = response.value?.items.flatMap(entry => entry.sessions).find(item => item.sessionId === filters.value.sessionId)
  if (!session) return 'Session'
  return session.sessionNumber ? `Session ${session.sessionNumber}` : session.title
})

const applySearch = () => router.push(withQuery({ search: searchInput.value.trim() || undefined }))
const clearFilters = () => router.push({ query: {} })
</script>

<template>
  <div class="min-w-0 space-y-4">
    <CampaignPageHeader title="Journal" :count="response?.pagination.total" />
    <UCard class="bg-muted">
      <form role="search" aria-label="Search journal" class="flex flex-wrap items-end gap-2" @submit.prevent="applySearch">
        <UFormField label="Search journal" name="journalSearch" class="min-w-0 flex-1 basis-60">
          <UInput v-model="searchInput" icon="i-lucide-search" placeholder="Title, body, or tag" class="w-full" />
        </UFormField>
        <UButton type="submit" variant="outline">Search</UButton>
      </form>
      <div v-if="isFiltered" class="mt-3 flex flex-wrap items-center gap-2">
        <UButton v-if="filters.search" :to="withQuery({ search: undefined })" size="xs" color="neutral" variant="soft" trailing-icon="i-lucide-x" :aria-label="`Remove search ${filters.search}`">“{{ filters.search }}”</UButton>
        <UButton v-if="filters.tag" :to="withQuery({ tag: undefined })" size="xs" color="neutral" variant="soft" trailing-icon="i-lucide-x" :aria-label="`Remove tag filter ${filters.tag}`">Tag: {{ filters.tag }}</UButton>
        <UButton v-if="filters.sessionId" :to="withQuery({ session: undefined })" size="xs" color="neutral" variant="soft" trailing-icon="i-lucide-x" :aria-label="`Remove session filter ${sessionFilterLabel}`">{{ sessionFilterLabel }}</UButton>
        <UButton size="xs" color="neutral" variant="ghost" @click="clearFilters">Clear all</UButton>
      </div>
    </UCard>

    <SharedResourceState
      :pending="pending"
      :error="error"
      :has-data="Boolean(response)"
      :empty="!response?.items.length"
      :no-matches="isFiltered"
      error-message="Unable to load journal entries."
      empty-message="No journal entries shared yet."
      @retry="refresh"
      @clear="clearFilters"
    >
      <SharedListItemCard v-for="entry in response?.items" :key="entry.id">
        <article>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="type-record">{{ entry.title }}</h2>
            <p class="text-xs text-muted">
              {{ formatDateTime(entry.updatedAt) }}
            </p>
          </div>
          <p class="mt-1 text-xs text-muted">By {{ entry.authorName }}</p>

          <div v-if="entry.tags.length || entry.sessions.length" class="mt-2 flex flex-wrap gap-1">
            <UButton
              v-for="tag in entry.tags"
              :key="`${entry.id}-${tag.id}`"
              :to="withQuery({ tag: tag.displayLabel })"
              size="xs"
              color="neutral"
              variant="soft"
              :aria-label="`Filter by tag ${tag.displayLabel}`"
            >
              {{ tag.displayLabel }}
            </UButton>
            <UButton
              v-for="session in entry.sessions"
              :key="`${entry.id}-${session.sessionId}`"
              :to="withQuery({ session: session.sessionId })"
              size="xs"
              color="primary"
              variant="outline"
              icon="i-lucide-scroll-text"
              :aria-label="`Filter by ${session.sessionNumber ? `Session ${session.sessionNumber}` : session.title}`"
            >
              {{ session.sessionNumber ? `Session ${session.sessionNumber}` : session.title }}
            </UButton>
          </div>

          <MDC :value="entry.contentMarkdown" tag="div" class="prose prose-sm mt-3 max-w-none" />
        </article>
      </SharedListItemCard>

      <div v-if="response && response.pagination.totalPages > 1" class="flex justify-center">
        <UPagination
          :page="response.pagination.page"
          :total="response.pagination.total"
          :items-per-page="response.pagination.pageSize"
          :to="(page: number) => withQuery({ page: page > 1 ? page : undefined })"
        />
      </div>
    </SharedResourceState>
  </div>
</template>
