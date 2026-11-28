<script setup lang="ts">
const { publicSlug, publicCampaign } = await usePublicCampaignPageContext()
const { data: recaps, pending, error, refresh } = await useAsyncData(
  () => `public-campaign-recaps-${publicSlug.value}`,
  () => publicCampaign.getRecaps(publicSlug.value),
)
// The active queue outlives this route; pin its public-access scope.
const playbackSlug = publicSlug.value
const resolvePlayback = (id: string) => publicCampaign.getRecapPlaybackUrl(playbackSlug, id)
</script>

<template>
  <div class="min-w-0 space-y-4">
    <CampaignPageHeader title="Recaps" :count="recaps?.length" />
    <SharedResourceState :pending="pending" :error="error" :has-data="Boolean(recaps)" error-message="Unable to load recaps." @retry="refresh">
      <template #loading><USkeleton class="h-64" /></template>
      <CampaignRecapWatch :key="publicSlug" :recaps="recaps" :base-path="`/public/${publicSlug}`" :resolve-playback="resolvePlayback" />
    </SharedResourceState>
  </div>
</template>
