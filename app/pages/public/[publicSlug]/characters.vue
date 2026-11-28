<script setup lang="ts">
const { publicSlug, publicCampaign } = await usePublicCampaignPageContext()

const {
  data: characters,
  pending,
  error,
  refresh,
} = await useAsyncData(
  () => `public-campaign-characters-${publicSlug.value}`,
  () => publicCampaign.getCharacters(publicSlug.value)
)
</script>

<template>
  <div class="min-w-0 space-y-4">
    <CampaignPageHeader title="Characters" :count="characters?.length" />
    <SharedResourceState :pending="pending" :error="error" :has-data="Boolean(characters)" :empty="!characters?.length" error-message="Unable to load characters." empty-message="No characters shared yet." @retry="refresh">
      <div class="grid gap-3 sm:grid-cols-2">
        <SharedListItemCard
          v-for="character in characters"
          :key="`${character.name}-${character.roleLabel || ''}`"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="flex min-w-0 items-start gap-3">
              <CharacterClassAvatar :src="character.portraitUrl || undefined" :name="character.name" />
              <div class="min-w-0 space-y-1">
                <h2 class="uppercase text-highlighted type-record break-words">{{ character.name }}</h2>
                <p v-if="character.roleLabel" class="text-sm italic text-muted">{{ character.roleLabel }}</p>
              </div>
            </div>
            <UBadge :color="character.campaignStatus === 'ACTIVE' ? 'success' : 'neutral'" variant="outline" class="shrink-0">
              {{ character.campaignStatus === 'ACTIVE' ? 'Active' : 'Inactive' }}
            </UBadge>
          </div>
          <p v-if="character.notes" class="mt-3 whitespace-pre-line text-sm text-muted">{{ character.notes }}</p>
        </SharedListItemCard>
      </div>
    </SharedResourceState>
  </div>
</template>
