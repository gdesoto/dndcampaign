<script setup lang="ts">
const { publicSlug, publicCampaign } = await usePublicCampaignPageContext()

const {
  data: milestones,
  pending,
  error,
  refresh,
} = await useAsyncData(
  () => `public-campaign-milestones-${publicSlug.value}`,
  () => publicCampaign.getMilestones(publicSlug.value)
)

const { milestoneStatusColor } = useCampaignStatusBadges()
</script>

<template>
  <div class="min-w-0 space-y-4">
    <CampaignPageHeader title="Milestones" :count="milestones?.length" />
    <SharedResourceState :pending="pending" :error="error" :has-data="Boolean(milestones)" :empty="!milestones?.length" error-message="Unable to load milestones." empty-message="No milestones shared yet." @retry="refresh">
      <SharedListItemCard
        v-for="milestone in milestones"
        :key="`${milestone.title}-${milestone.createdAt}`"
      >
        <div class="flex flex-wrap items-center gap-2">
          <p class="type-record break-words">{{ milestone.title }}</p>
          <UBadge :color="milestoneStatusColor(milestone.isComplete)" variant="soft">
            {{ milestone.isComplete ? 'Complete' : 'Open' }}
          </UBadge>
        </div>
        <p v-if="milestone.description" class="mt-1 text-xs text-muted">{{ milestone.description }}</p>
      </SharedListItemCard>
    </SharedResourceState>
  </div>
</template>
