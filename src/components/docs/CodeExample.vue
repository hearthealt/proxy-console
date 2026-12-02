<script setup lang="ts">
import { NButton, NIcon, useMessage } from 'naive-ui'
import { Copy, Check } from '@vicons/tabler'
import { onUnmounted, ref } from 'vue'
import { copy } from '@/utils/clipboard'

const props = defineProps<{ code: string; label: string }>()
const message = useMessage(), copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
async function copyCode() {
  try {
    await copy(props.code)
    copied.value = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { copied.value = false }, 1800)
  } catch (e) { message.error((e as Error).message) }
}
onUnmounted(() => { if (timer) clearTimeout(timer) })
</script>

<template>
  <div class="code-example">
    <div class="code-example-bar"><span>{{ label }}</span><n-button size="small" quaternary :aria-label="`复制${label}示例`" @click="copyCode"><template #icon><n-icon :component="copied ? Check : Copy" /></template>{{ copied ? '已复制' : '复制' }}</n-button></div>
    <pre tabindex="0" :aria-label="label"><code>{{ code }}</code></pre>
  </div>
</template>
