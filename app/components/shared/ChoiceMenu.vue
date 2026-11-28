<script setup lang="ts">
// An icon button that picks one option. A radio group (not menu checkboxes)
// tells assistive technology that exactly one option applies.
defineProps<{
  label: string
  icon: string
  items: { label: string, value: string, icon?: string }[]
  // Highlights the trigger while a non-default option is chosen.
  active?: boolean
  size?: 'sm' | 'md'
}>()
const model = defineModel<string>({ required: true })
const open = ref(false)
const choose = (value: string) => { model.value = value; open.value = false }
</script>

<template>
  <UTooltip :text="label">
    <UPopover v-model:open="open" :content="{ align: 'end' }">
      <UButton :icon="icon" :color="active ? 'primary' : 'neutral'" :variant="active ? 'soft' : 'ghost'" :size="size || 'sm'" :aria-label="label" />
      <template #content>
        <URadioGroup :model-value="model" :items="items" :legend="label" class="p-3" :ui="{ legend: 'type-label text-muted mb-2' }" @update:model-value="value => choose(String(value))">
          <template #label="{ item }">
            <span class="inline-flex items-center gap-2"><UIcon v-if="item.icon" :name="item.icon" class="size-4 text-muted" aria-hidden="true" />{{ item.label }}</span>
          </template>
        </URadioGroup>
      </template>
    </UPopover>
  </UTooltip>
</template>
