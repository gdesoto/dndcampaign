<script setup lang="ts">
const publicCampaign = usePublicCampaign()
const search = ref('')
const debouncedSearch = ref('')

let debounceTimer: ReturnType<typeof setTimeout> | null = null
watch(search, (value) => {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    debouncedSearch.value = value.trim()
  }, 250)
})

const {
  data: campaigns,
  pending,
  refresh,
} = await useAsyncData(
  () => `public-campaign-directory-${debouncedSearch.value || 'all'}`,
  () => publicCampaign.listCampaigns({ search: debouncedSearch.value, limit: 48 }),
  { watch: [debouncedSearch] }
)
</script>

<template>
  <div class="min-w-0 space-y-4">
    <CampaignPageHeader title="Public campaigns" />
    <UInput
      v-model="search"
      icon="i-lucide-search"
      placeholder="Search by campaign name, system, or DM"
      aria-label="Search public campaigns"
      class="w-full"
    />

    <PublicCampaignDirectoryList
      :campaigns="campaigns"
      :loading="pending"
      empty-message="No listed public campaigns match your search."
    />

    <div class="flex justify-end">
      <UButton variant="outline" @click="() => refresh()">Refresh</UButton>
    </div>
  </div>
</template>

