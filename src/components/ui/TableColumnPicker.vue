<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NCheckbox, NCheckboxGroup, NIcon, NPopover } from 'naive-ui'
import { AdjustmentsHorizontal } from '@vicons/tabler'

const selection = defineModel<string[]>({ required: true })
const props = defineProps<{
  options: { label: string; value: string }[]
  defaults: string[]
  label: string
  size?: 'small' | 'medium'
}>()
const show = ref(false)
const trigger = ref<{ $el: HTMLButtonElement } | null>(null)
const isDefault = computed(() => selection.value.length === props.defaults.length && props.defaults.every(key => selection.value.includes(key)))
function close() { show.value = false; trigger.value?.$el.focus() }
</script>

<template>
  <n-popover v-model:show="show" trigger="click" placement="bottom-end">
    <template #trigger>
      <n-button ref="trigger" :size="size" :aria-label="label" :aria-expanded="show" @keydown.esc.stop="close">
        <template #icon><n-icon :component="AdjustmentsHorizontal" /></template>显示列
      </n-button>
    </template>
    <div class="column-popover-panel" @keydown.esc.stop="close">
      <div class="column-pop-head">
        <strong>显示列</strong>
        <button v-if="!isDefault" type="button" class="inline-copy-link" @click="selection = [...defaults]">恢复默认</button>
      </div>
      <n-checkbox-group v-model:value="selection" :min="1" class="column-options" :aria-label="label">
        <n-checkbox v-for="option in options" :key="option.value" :value="option.value" :label="option.label" />
      </n-checkbox-group>
    </div>
  </n-popover>
</template>
