<script setup lang="ts">
import { ref } from 'vue'
import { NPopover } from 'naive-ui'

defineProps<{ label: string }>()
const hovered = ref(false)
const pinned = ref(false)
function close() { hovered.value = pinned.value = false }
function toggle() { if (pinned.value) close(); else pinned.value = true }
</script>

<template>
  <n-popover trigger="hover" placement="bottom" :show="hovered || pinned" @update:show="hovered = $event">
    <template #trigger>
      <button
        type="button" class="cell-popover-trigger" :aria-label="label" :aria-expanded="hovered || pinned"
        @click="toggle" @blur="close" @keydown.esc.stop="close"
      ><slot name="trigger" /></button>
    </template>
    <slot />
  </n-popover>
</template>
