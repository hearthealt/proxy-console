<script setup lang="ts">
import { computed, ref } from 'vue'
import { NDataTable, NRadioGroup, NRadioButton, type DataTableColumns } from 'naive-ui'
import { ChartBar, CircleCheck, Stack2, Clock } from '@vicons/tabler'
import UsageFilters from './UsageFilters.vue'
import MetricStrip from '@/components/ui/MetricStrip.vue'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import { duration, number, rate, money } from '@/utils/format'
import type { GroupSummary, Stats } from '@/types'
const props = defineProps<{ stats: Stats | null; loading: boolean }>()
const group = ref<'providers' | 'models' | 'keys'>('providers')
const labels = { providers: '渠道', models: '模型', keys: '密钥' }
const columns = computed<DataTableColumns<GroupSummary>>(() => [
  { title: labels[group.value], key: 'name', minWidth: 190, ellipsis: { tooltip: true } },
  { title: '请求', key: 'requests', width: 95, render: r => number(r.requests) },
  { title: '成功率', key: 'successRate', width: 95, render: r => rate(r.successRate) },
  { title: '客户端断开', key: 'disconnected', width: 105, render: r => number(r.disconnected) },
  { title: '输入 Tokens', key: 'promptTokens', width: 130, render: r => number(r.promptTokens) },
  { title: '输出 Tokens', key: 'completionTokens', width: 130, render: r => number(r.completionTokens) },
  { title: '推理 Tokens', key: 'reasoningTokens', width: 130, render: r => number(r.reasoningTokens) },
  { title: '缓存读取 Tokens', key: 'cachedTokens', width: 145, render: r => number(r.cachedTokens) },
  { title: '缓存写入 Tokens', key: 'cacheWriteTokens', width: 145, render: r => number(r.cacheWriteTokens) },
  { title: '总 Tokens', key: 'totalTokens', width: 125, render: r => number(r.totalTokens) },
  { title: '平均耗时', key: 'avgDurationMs', width: 115, render: r => duration(r.avgDurationMs) },
  { title: '首字延迟', key: 'avgFirstTokenMs', width: 115, render: r => duration(r.avgFirstTokenMs) },
  { title: '费用（USD）', key: 'cost', width: 125, render: r => money(r.cost) },
  { title: '费用已知请求', key: 'costSamples', width: 125, render: r => number(r.costSamples) },
])
const max = computed(() => Math.max(1, ...(props.stats?.buckets.map(b => b.requests) || [])))
const chartBars = computed(() => (props.stats?.buckets || []).map((b, i, list) => {
  const width = 1000 / list.length, height = b.requests / max.value * 135
  return { ...b, x: i * width + width * .2, width: width * .6, y: 150 - height, height, errorHeight: b.errors / max.value * 135 }
}))
const timeLabel = (ts: number) => new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <DataWorkspace aria-label="用量趋势与汇总">
    <template #toolbar><UsageFilters /></template>
    <MetricStrip label="用量概览" :items="[
      { label: '请求', value: number(stats?.requests), icon: ChartBar },
      { label: '成功率', value: rate(stats?.successRate), icon: CircleCheck },
      { label: '总 Tokens', value: number(stats?.totalTokens), icon: Stack2 },
      { label: '平均耗时', value: duration(stats?.avgDurationMs), icon: Clock },
    ]" />
    <div class="usage-visuals">
      <div class="trend-plot">
        <div class="chart-legend"><span><i class="legend-primary" />请求</span><span><i class="legend-red" />失败</span><span class="chart-peak">峰值 {{ number(stats?.buckets.length ? Math.max(...stats.buckets.map(b => b.requests)) : 0) }}</span></div>
        <svg viewBox="0 0 1000 162" preserveAspectRatio="none" class="usage-chart" role="img" aria-label="请求量趋势">
          <line v-for="y in [15, 60, 105, 150]" :key="y" x1="0" :y1="y" x2="1000" :y2="y" stroke="#e2e8f0" stroke-width="1" />
          <g v-for="bar in chartBars" :key="bar.ts">
            <title>{{ timeLabel(bar.ts) }}：{{ bar.requests }} 请求，{{ bar.errors }} 失败</title>
            <rect :x="bar.x" :y="bar.y" :width="bar.width" :height="bar.height" rx="2" class="chart-primary" />
            <rect :x="bar.x" :y="150 - bar.errorHeight" :width="bar.width" :height="bar.errorHeight" rx="2" class="chart-error" />
          </g>
        </svg>
        <div class="chart-labels"><span>{{ stats?.buckets[0] ? timeLabel(stats.buckets[0].ts) : '—' }}</span><span>{{ stats?.buckets.length ? timeLabel(stats.buckets[stats.buckets.length - 1]!.ts) : '—' }}</span></div>
      </div>
      <aside class="trend-details" aria-label="更多用量指标">
        <div class="secondary-metrics"><span>失败 <b>{{ number(stats?.errors) }}</b></span><span>客户端断开 <b>{{ number(stats?.disconnected) }}</b></span><span>P95 <b>{{ duration(stats?.p95DurationMs) }}</b></span><span>首字延迟 <b>{{ duration(stats?.avgFirstTokenMs) }}</b></span><span>费用 <b>{{ money(stats?.cost) }}</b></span><span>费用已知 <b>{{ number(stats?.costSamples) }} / {{ number(stats?.requests) }}</b></span></div>
        <p v-if="stats && ((stats.costSamples ?? stats.requests) < stats.requests || (stats.cachedTokensSamples ?? stats.requests) < stats.requests)" class="field-note">仅汇总上游已返回的用量；未知字段显示 —。成功率不含客户端断开。</p>
      </aside>
    </div>
  </DataWorkspace>
  <DataWorkspace aria-label="用量明细">
    <template #toolbar><div class="table-toolbar">
      <n-radio-group v-model:value="group" size="small">
        <n-radio-button value="providers">渠道</n-radio-button>
        <n-radio-button value="models">模型</n-radio-button>
        <n-radio-button value="keys">密钥</n-radio-button>
      </n-radio-group>
      <span class="muted">共 {{ number(stats?.[group]?.length || 0) }} 项</span>
    </div></template>
    <n-data-table :columns="columns" :data="stats?.[group] || []" :loading="loading" :bordered="false" size="small" :scroll-x="1660" :pagination="(stats?.[group].length || 0) > 10 ? { pageSize: 10 } : false" :row-key="(r: GroupSummary) => r.id" />
  </DataWorkspace>
</template>
