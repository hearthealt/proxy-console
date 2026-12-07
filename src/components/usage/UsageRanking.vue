<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import { NEmpty, NIcon, NInput, NPagination, NSelect, NSpin } from 'naive-ui'
import { ChartBar, Search } from '@vicons/tabler'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import AdaptiveDataTable from '@/components/ui/AdaptiveDataTable.vue'
import CellPopover from '@/components/ui/CellPopover.vue'
import TableColumnPicker from '@/components/ui/TableColumnPicker.vue'
import { useElementWidth } from '@/composables/useElementWidth'
import { useListSort } from '@/composables/useListSort'
import { useTableColumns, type TableField } from '@/composables/useTableColumns'
import { duration, number, rate, money } from '@/utils/format'
import type { GroupSummary, Stats, UsageGroup } from '@/types'

const props = defineProps<{ stats: Stats | null; loading: boolean }>()
const emit = defineEmits<{ 'view-requests': [group: UsageGroup, id: string] }>()
const dimensions: UsageGroup[] = ['providers', 'models', 'keys']
const labels = { providers: '渠道', models: '模型', keys: '密钥' }
const group = ref<UsageGroup>('providers')
const search = ref('')
const layout = ref<HTMLElement | null>(null)
const width = useElementWidth(layout)
const compact = computed(() => width.value > 0 && width.value < 740)
const page = ref(1)
const pageSize = 10
const filtered = computed(() => {
  const rows = props.stats?.[group.value] ?? [], query = search.value.trim().toLowerCase()
  return query ? rows.filter(row => (row.name || row.id).toLowerCase().includes(query)) : rows
})

const { sort, options, sorted } = useListSort(filtered, [
  { key: 'name', label: '名称', value: r => r.name },
  { key: 'requests', label: '请求量', value: r => r.requests },
  { key: 'successRate', label: '成功率', value: r => r.successRate },
  { key: 'disconnected', label: '客户端断开', value: r => r.disconnected },
  { key: 'totalTokens', label: '总 Tokens', value: r => r.totalTokens },
  { key: 'promptTokens', label: '输入 Tokens', value: r => r.promptTokens },
  { key: 'completionTokens', label: '输出 Tokens', value: r => r.completionTokens },
  { key: 'avgFirstTokenMs', label: '平均首字延迟', value: r => r.avgFirstTokenMs },
  { key: 'avgDurationMs', label: '平均耗时', value: r => r.avgDurationMs },
  { key: 'cost', label: '已知费用', value: r => r.cost },
])

const pageCount = computed(() => Math.max(1, Math.ceil(sorted.value.length / pageSize)))
const rows = computed(() => sorted.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch([group, search, sort], () => { page.value = 1 })
watch(pageCount, count => { page.value = Math.min(page.value, count) })
const emptyText = computed(() => search.value.trim() ? `无匹配的${labels[group.value]}数据` : '当前时间范围内暂无调用统计')

const RankingName = ({ row }: { row: GroupSummary }) => {
  const dimension = group.value
  const name = row.name || (row.id === 'unknown' ? '未知' : row.id) || '—'
  if (!row.id || (dimension === 'models' ? !row.name : row.id === 'unknown')) return h('strong', { class: 'provider-name' }, name)
  return h('button', {
    type: 'button',
    class: 'ranking-name-link',
    title: `查看 ${name} 的请求记录`,
    'aria-label': `查看 ${name} 的请求记录`,
    onClick: () => emit('view-requests', dimension, row.id),
  }, name)
}

const Pair = (label: string, value: string) => h('span', { class: 'ranking-line' }, [h('span', label), h('b', value)])
const RequestCount = ({ row: r }: { row: GroupSummary }) => h('div', { class: 'stacked-cell' }, [
  h('strong', { class: 'cell-primary-num' }, number(r.requests)),
  h('span', { class: 'muted' }, `失败 ${number(r.errors)} · 断开 ${number(r.disconnected)}`),
])
const SuccessRate = ({ row: r }: { row: GroupSummary }) => {
  if (r.successRate == null) return '—'
  const tone = r.successRate >= 0.98 ? 'positive' : r.successRate >= 0.9 ? 'warning' : 'danger'
  return h('div', { class: 'stacked-cell ranking-rate' }, [
    h('strong', { class: tone === 'positive' ? 'state-on' : `text-${tone}` }, rate(r.successRate)),
    h('span', { class: 'mini-bar-track', 'aria-hidden': 'true' }, [h('span', { class: `mini-bar-fill fill-${tone}`, style: { width: `${r.successRate * 100}%` } })]),
  ])
}
const Tokens = ({ row: r }: { row: GroupSummary }) => h('div', { class: 'stacked-cell' }, [
  h('strong', { class: 'cell-primary-num' }, number(r.totalTokens)),
  h(CellPopover, { label: `${r.name}：Token 明细` }, {
    trigger: () => h('span', { class: 'quota-caption' }, 'Token 明细'),
    default: () => h('div', { class: 'quota-popover-grid' }, [
      Pair('输入', number(r.promptTokens)), Pair('输出', number(r.completionTokens)),
      Pair('推理', number(r.reasoningTokens)), Pair('缓存读取', number(r.cachedTokens)), Pair('缓存写入', number(r.cacheWriteTokens)),
    ]),
  }),
])
const Latency = ({ row: r }: { row: GroupSummary }) => h('div', { class: 'stacked-cell' }, [
  Pair('平均', duration(r.avgDurationMs)), Pair('首字', duration(r.avgFirstTokenMs)),
])
const Cost = ({ row: r }: { row: GroupSummary }) => h('div', { class: 'stacked-cell' }, [
  h('strong', { class: 'cell-primary-num' }, money(r.cost)),
  h('span', { class: 'muted' }, `已知 ${number(r.costSamples)} / ${number(r.requests)}`),
])
const defaultFields = ['requests', 'errors', 'disconnected', 'successRate', 'totalTokens', 'avgDurationMs', 'avgFirstTokenMs', 'cost']
const fields = computed<TableField<GroupSummary>[]>(() => [
  { title: labels[group.value], key: 'name', required: true, minWidth: 136, render: row => h(RankingName, { row }) },
  { title: '请求数', key: 'requests', width: 86, align: 'right', render: r => number(r.requests) },
  { title: '失败数', key: 'errors', width: 80, align: 'right', render: r => number(r.errors) },
  { title: '客户端断开', key: 'disconnected', width: 104, align: 'right', render: r => number(r.disconnected) },
  { title: '成功率', key: 'successRate', width: 92, align: 'right', render: row => h(SuccessRate, { row }) },
  { title: '总 Tokens', key: 'totalTokens', width: 104, align: 'right', render: r => number(r.totalTokens) },
  { title: '输入 Tokens', key: 'promptTokens', width: 106, align: 'right', render: r => number(r.promptTokens) },
  { title: '输出 Tokens', key: 'completionTokens', width: 106, align: 'right', render: r => number(r.completionTokens) },
  { title: '推理 Tokens', key: 'reasoningTokens', width: 106, align: 'right', render: r => number(r.reasoningTokens) },
  { title: '缓存读取 Tokens', key: 'cachedTokens', width: 126, align: 'right', render: r => number(r.cachedTokens) },
  { title: '缓存写入 Tokens', key: 'cacheWriteTokens', width: 126, align: 'right', render: r => number(r.cacheWriteTokens) },
  { title: '平均耗时', key: 'avgDurationMs', width: 96, align: 'right', render: r => duration(r.avgDurationMs) },
  { title: '平均首字延迟', key: 'avgFirstTokenMs', width: 108, align: 'right', render: r => duration(r.avgFirstTokenMs) },
  { title: '已知费用（USD）', key: 'cost', width: 120, align: 'right', render: r => money(r.cost) },
  { title: '费用已知样本数', key: 'costSamples', width: 120, align: 'right', render: r => number(r.costSamples) },
])
const { columns, selection, options: columnOptions } = useTableColumns('usageRankingColumns', fields, defaultFields)
</script>

<template>
  <div ref="layout" class="usage-ranking">
    <DataWorkspace aria-label="用量明细">
      <template #toolbar>
        <div class="table-toolbar ranking-toolbar">
          <div class="segmented-pills" role="group" aria-label="汇总分组维度">
            <button v-for="dim in dimensions" :key="dim" type="button" :aria-pressed="group === dim" :class="['seg-pill', { active: group === dim }]" @click="group = dim">
              {{ labels[dim] }}
            </button>
          </div>
          <div class="toolbar-right-actions">
            <n-input v-model:value="search" clearable size="small" class="group-search-input" :placeholder="`搜索${labels[group]}名称…`" :input-props="{ autocomplete: 'off', 'aria-label': '搜索汇总项' }">
              <template #prefix><n-icon :component="Search" /></template>
            </n-input>
            <n-select v-model:value="sort" size="small" class="list-sort-select" :options="options" clearable placeholder="排序" aria-label="用量排行排序" />
            <TableColumnPicker v-if="!compact" v-model="selection" :options="columnOptions" :defaults="defaultFields" label="选择用量显示列" size="small" />
          </div>
        </div>
      </template>
      <AdaptiveDataTable v-if="!compact" class="ranking-table" :columns="columns" :data="rows" :loading="loading" :bordered="false" size="small" :row-key="(r: GroupSummary) => r.id">
        <template #empty><n-empty :description="emptyText"><template #icon><n-icon :component="ChartBar" /></template></n-empty></template>
      </AdaptiveDataTable>
      <n-spin v-else :show="loading">
        <ul v-if="rows.length" class="compact-list ranking-list">
          <li v-for="row in rows" :key="row.id" class="compact-record">
            <div class="compact-record-head"><RankingName :row="row" /><SuccessRate :row="row" /></div>
            <dl class="compact-record-fields">
              <div><dt>请求</dt><dd><RequestCount :row="row" /></dd></div>
              <div><dt>Tokens</dt><dd><Tokens :row="row" /></dd></div>
              <div><dt>延迟</dt><dd><Latency :row="row" /></dd></div>
              <div><dt>费用（USD）</dt><dd><Cost :row="row" /></dd></div>
            </dl>
          </li>
        </ul>
        <n-empty v-else class="workspace-empty" :description="emptyText"><template #icon><n-icon :component="ChartBar" /></template></n-empty>
      </n-spin>
      <template #footer>
        <span>共 {{ number(filtered.length) }} 项</span>
        <n-pagination v-if="pageCount > 1" v-model:page="page" :page-count="pageCount" :page-slot="compact ? 3 : 5" size="small" />
      </template>
    </DataWorkspace>
  </div>
</template>

<style scoped>
.usage-ranking :deep(.ranking-name-link) {
  display: inline-block;
  min-width: 0;
  max-width: 100%;
  padding: 2px 0;
  overflow: hidden;
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  font-weight: 600;
  text-align: start;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: middle;
  cursor: pointer;
}
.usage-ranking :deep(.ranking-name-link:hover), .usage-ranking :deep(.ranking-name-link:focus-visible) { text-decoration: underline; }
</style>
