<script setup lang="ts">
const { route, publicSlug, overview, overviewPending, overviewError, refreshOverview } = await usePublicCampaignPageContext()

const section = computed(() => publicCampaignSections.find(entry => entry.path === route.path.split('/')[3]))
// Pages for sections the owner turned off would only fetch a 404, so they are not rendered.
const sectionShared = computed(() => !section.value || Boolean(overview.value?.sections[section.value.key]))

const sectionLabel = computed(() => section.value?.label || 'Overview')
const pageTitle = computed(() =>
  overview.value ? `${sectionLabel.value} | ${overview.value.campaign.name} | DM Vault` : 'Public campaign | DM Vault'
)
const pageDescription = computed(() => {
  const campaign = overview.value?.campaign
  if (!campaign) return 'A public campaign on DM Vault.'
  return campaign.description || `${campaign.name}, a ${campaign.system} campaign on DM Vault.`
})
useSeoMeta({
  title: pageTitle,
  ogTitle: pageTitle,
  description: pageDescription,
  ogDescription: pageDescription,
})
</script>

<template>
  <div class="space-y-4">
    <SharedResourceState :pending="overviewPending" :has-data="Boolean(overview)" :error="overviewError" :empty="!overview" error-message="This public campaign is unavailable." empty-message="This public campaign is unavailable." @retry="refreshOverview">
      <PublicCampaignHeader v-if="overview" :public-slug="publicSlug" :overview="overview" />
      <NuxtPage v-if="sectionShared" />
      <SharedResourceState v-else :pending="false" empty empty-message="This section isn't shared for this campaign.">
        <template #emptyActions>
          <UButton :to="`/public/${publicSlug}`" variant="outline" icon="i-lucide-arrow-left">Campaign overview</UButton>
        </template>
      </SharedResourceState>
    </SharedResourceState>
  </div>
</template>
