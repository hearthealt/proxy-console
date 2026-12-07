<script setup lang="ts">
import { computed } from 'vue'
import { ChartBar, CircleCheck, Stack2, Clock } from '@vicons/tabler'
import UsageFilters from './UsageFilters.vue'
import UsageTrend from './UsageTrend.vue'
import UsageRanking from './UsageRanking.vue'
import MetricStrip from '@/components/ui/MetricStrip.vue'
import { duration, number, rate, money } from '@/utils/format'
import type { Stats } from '@/types'

const props = defineProps<{ stats: Stats | null; loading: boolean }>()
const tokenBreakdown = computed(() => {
  const input = props.stats?.promptTokens, output = props.stats?.completionTokens
  if (input == null || output == null || input + output === 0) return null
  const inputPct = Math.round(input / (input + output) * 100)
  return { input: inputPct, output: 100 - inputPct }
})
</script>

<template>
  <div class="usage-studio">
    <div class="table-surface filter-surface"><UsageFilters /></div>

    <MetricStrip
      label="用量概览"
      :items="[
        {
          label: '请求总量',
          value: number(stats?.requests),
          icon: ChartBar,
          tone: 'accent',
          sub: `失败 ${number(stats?.errors)} · 客户端断开 ${number(stats?.disconnected)}`,
        },
        {
          label: '成功率',
          value: rate(stats?.successRate),
          icon: CircleCheck,
          tone: stats?.successRate == null ? undefined : stats.successRate >= 0.98 ? 'positive' : stats.successRate >= 0.9 ? 'warning' : 'danger',
          sub: '不含客户端主动中断连接',
        },
        {
          label: '总 Tokens',
          value: number(stats?.totalTokens),
          icon: Stack2,
          sub: `累计费用 ${money(stats?.cost)}（已知 ${number(stats?.costSamples)} / ${number(stats?.requests)}）`,
        },
        {
          label: '平均耗时',
          value: duration(stats?.avgDurationMs),
          icon: Clock,
          sub: `P95 ${duration(stats?.p95DurationMs)} · 首字 ${duration(stats?.avgFirstTokenMs)}`,
        },
      ]"
    />

    <section class="table-surface usage-visuals" aria-label="用量趋势与结构拆解">
      <UsageTrend :buckets="stats?.buckets ?? []" />

      <aside class="trend-details" aria-label="Token 与成本构成">
        <h3 class="side-panel-title">Token 构成</h3>
        <div v-if="tokenBreakdown" class="token-ratio-box">
          <div class="token-ratio-bar" aria-hidden="true">
            <span class="ratio-prompt" :style="{ width: `${tokenBreakdown.input}%` }" />
            <span class="ratio-completion" :style="{ width: `${tokenBreakdown.output}%` }" />
          </div>
          <div class="token-ratio-labels">
            <span>输入 {{ tokenBreakdown.input }}%</span><span>输出 {{ tokenBreakdown.output }}%</span>
          </div>
        </div>
        <div class="secondary-metrics">
          <span>输入 Tokens <b>{{ number(stats?.promptTokens) }}</b></span>
          <span>缓存读取 Tokens <b>{{ number(stats?.cachedTokens) }}</b></span>
          <span>缓存写入 Tokens <b>{{ number(stats?.cacheWriteTokens) }}</b></span>
          <span>输出 Tokens <b>{{ number(stats?.completionTokens) }}</b></span>
          <span>推理 Tokens <b>{{ number(stats?.reasoningTokens) }}</b></span>
          <span>已知总费用 <b>{{ money(stats?.cost) }}</b></span>
        </div>
        <p v-if="stats?.requests" class="field-note">
          仅汇总上游已返回的用量；未知字段显示 —。缓存和推理不重复计入比例。
        </p>
      </aside>
    </section>

    <UsageRanking :stats="stats" :loading="loading" />
  </div>
</template>
