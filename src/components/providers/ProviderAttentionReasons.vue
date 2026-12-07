<script setup lang="ts">
import { NButton, NPopover } from 'naive-ui'
import { date, number } from '@/utils/format'
import { cloudflareQuotaSource } from '@/utils/provider-quota'
import type { ProviderAttention } from '@/utils/provider-operations'

defineProps<{ providerName: string; reasons: readonly ProviderAttention[] }>()

const quotaLabels = { free: '免费余量', guard: '保护额度余量', '5h': '5 小时积分余量', '7d': '7 天积分余量' }
function label(reason: ProviderAttention) {
  if (reason.kind === 'cooldown') return '熔断冷却'
  if (reason.kind === 'renewal') return '续期失败'
  return reason.remaining === 0 ? '余量为零' : '余量偏低'
}
function detail(reason: ProviderAttention) {
  if (reason.kind === 'cooldown') return `冷却至 ${date(reason.until)}${reason.error ? ` · ${reason.error}` : ''}`
  if (reason.kind === 'renewal') return [reason.error || '凭据未能续期', reason.at ? date(reason.at) : ''].filter(Boolean).join(' · ')
  const unit = reason.scope === 'free' || reason.scope === 'guard' ? ' Neurons' : ''
  return `${quotaLabels[reason.scope]}：${number(reason.remaining)} / ${number(reason.limit)}${unit} · ${cloudflareQuotaSource(reason.source)}`
}
</script>

<template>
  <n-popover v-if="reasons[0]" trigger="click" placement="bottom-start" style="max-width: min(340px, calc(100vw - 24px))">
    <template #trigger>
      <n-button
        size="tiny"
        secondary
        type="warning"
        :aria-label="`${providerName} 待处理原因：${reasons.map(label).join('、')}`"
      >{{ label(reasons[0]) }}{{ reasons.length > 1 ? ` +${reasons.length - 1}` : '' }}</n-button>
    </template>
    <ul class="provider-attention-details" aria-label="待处理原因">
      <li v-for="(reason, i) in reasons" :key="i">
        <strong>{{ label(reason) }}</strong>
        <span>{{ detail(reason) }}</span>
      </li>
    </ul>
  </n-popover>
</template>

<style scoped>
.provider-attention-details { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; font-size: 12px; overflow-wrap: anywhere; }
.provider-attention-details li { display: grid; gap: 2px; min-width: 0; }
.provider-attention-details li + li { padding-top: 6px; border-top: 1px solid var(--border); }
.provider-attention-details span { color: var(--text-secondary); font-variant-numeric: tabular-nums; }
</style>
