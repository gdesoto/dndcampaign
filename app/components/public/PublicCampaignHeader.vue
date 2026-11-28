<script setup lang="ts">
type PublicOverview = {
  campaign: {
    name: string
    system: string
    dungeonMasterName: string | null
  }
  sections: Record<(typeof publicCampaignSections)[number]['key'], boolean>
}

const props = defineProps<{
  publicSlug: string
  overview: PublicOverview
}>()

const sectionLinks = computed(() => {
  const base = `/public/${props.publicSlug}`
  return [
    { label: 'Overview', to: base, exact: true, icon: 'i-lucide-layout-dashboard' },
    ...publicCampaignSections
      .filter(section => props.overview.sections[section.key])
      .map(section => ({ label: section.label, to: `${base}/${section.path}`, icon: section.icon })),
  ]
})
</script>

<template>
  <UCard>
    <div class="space-y-4">
      <div class="space-y-1">
        <p class="type-title text-highlighted">{{ overview.campaign.name }}</p>
        <p class="text-sm text-muted">
          {{ overview.campaign.system }}
          <template v-if="overview.campaign.dungeonMasterName">
            · DM: {{ overview.campaign.dungeonMasterName }}
          </template>
        </p>
      </div>

      <nav aria-label="Public campaign sections" class="overflow-x-auto">
        <UNavigationMenu :items="sectionLinks" highlight class="min-w-max" />
      </nav>
    </div>
  </UCard>
</template>
