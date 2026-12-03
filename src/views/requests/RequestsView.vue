<script setup lang="ts">
import { computed, h, ref, type VNodeChild } from 'vue'
import { NButton, NIcon, NDataTable, NSpin, NTag, NPagination, NPopover, NCheckboxGroup, NCheckbox, NEmpty, useMessage, type DataTableColumns } from 'naive-ui'
import { ArrowUpRight, AdjustmentsHorizontal, Download } from '@vicons/tabler'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import UsageFilters from '@/components/usage/UsageFilters.vue'
import { exportRequests } from '@/api/usage'
import { date, duration, number, money } from '@/utils/format'
import { errorLabel, requestResult } from '@/utils/request-status'
import { actionButton } from '@/composables/useTableActions'
import { useElementWidth } from '@/composables/useElementWidth'
import { useConsoleStore } from '@/store/console'
import type { UsageRecord } from '@/types'

const emit = defineEmits<{ detail: [UsageRecord] }>(), message = useMessage()
const { records, total, page, loading, requestFields, query } = useConsoleStore()
const exportBusy = ref(false)
const layout = ref<HTMLElement | null>(null), width = useElementWidth(layout)
const compact = computed(() => width.value > 0 && width.value < 680)
const openDetail = (record: UsageRecord) => emit('detail', record)
async function exportCsv() { if (exportBusy.value) return; exportBusy.value = true; try { await exportRequests(query.value); message.success('已导出') } catch (e) { message.error((e as Error).message) } finally { exportBusy.value = false } }

type RecordField = {
  title: string
  key: string
  width: number
  ellipsis?: { tooltip: true }
  render: (record: UsageRecord) => VNodeChild
}
const recordColumns: RecordField[] = [
  { title: '请求 ID', key: 'id', width: 290, ellipsis: { tooltip: true }, render: r => r.id || '—' },
  { title: '时间', key: 'ts', width: 165, render: r => date(r.ts) },
  { title: '渠道', key: 'providerName', width: 140, ellipsis: { tooltip: true }, render: r => r.providerName || '—' },
  { title: '密钥名称', key: 'keyName', width: 140, ellipsis: { tooltip: true }, render: r => r.keyName || '—' },
  { title: '模型', key: 'model', width: 210, ellipsis: { tooltip: true }, render: r => r.model || '—' },
  { title: '上游模型', key: 'upstreamModel', width: 220, ellipsis: { tooltip: true }, render: r => r.upstreamModel || '—' },
  { title: '结果', key: 'ok', width: 90, render: r => h(NTag, { type: r.ok ? 'success' : r.errorCode === 'client_disconnected' ? 'warning' : 'error', size: 'small', bordered: false }, { default: () => requestResult(r) }) },
  { title: '状态码', key: 'status', width: 90, render: r => r.status ?? '—' },
  { title: '耗时', key: 'durationMs', width: 115, render: r => duration(r.durationMs) },
  { title: '首字延迟', key: 'firstTokenMs', width: 115, render: r => duration(r.firstTokenMs) },
  { title: '输入 Tokens', key: 'promptTokens', width: 125, render: r => number(r.promptTokens) },
  { title: '输出 Tokens', key: 'completionTokens', width: 125, render: r => number(r.completionTokens) },
  { title: '推理 Tokens', key: 'reasoningTokens', width: 125, render: r => number(r.reasoningTokens) },
  { title: '缓存读取 Tokens', key: 'cachedTokens', width: 145, render: r => number(r.cachedTokens) },
  { title: '缓存写入 Tokens', key: 'cacheWriteTokens', width: 145, render: r => number(r.cacheWriteTokens) },
  { title: '总 Tokens', key: 'totalTokens', width: 125, render: r => number(r.totalTokens) },
  { title: '费用（USD）', key: 'cost', width: 120, render: r => money(r.cost) },
  { title: '流式', key: 'stream', width: 80, render: r => r.stream ? '是' : '否' },
  { title: '客户端 IP', key: 'client', width: 145, render: r => r.client ?? '—' },
  { title: '错误码', key: 'errorCode', width: 180, render: r => r.errorCode ?? '—' },
  { title: '错误原因', key: 'errorReason', width: 160, render: r => errorLabel(r.errorCode, r.status) },
  { title: '来源', key: 'source', width: 100, render: r => r.source === 'probe' ? '模型检测' : r.source === 'playground' ? '在线调试' : '客户端' },
  { title: '尝试次数', key: 'attempts', width: 100, render: r => r.attempts?.length || '—' },
]
const selectedFields = computed(() => recordColumns.filter(field => requestFields.value.includes(field.key)))
const timeField = computed(() => selectedFields.value.find(field => field.key === 'ts'))
const resultField = computed(() => selectedFields.value.find(field => field.key === 'ok'))
const compactFields = computed(() => selectedFields.value.filter(field => field.key !== 'ts' && field.key !== 'ok'))
const FieldValue = ({ field, row }: { field: RecordField; row: UsageRecord }) => field.render(row)
const visibleRecordColumns = computed<DataTableColumns<UsageRecord>>(() => [
  ...selectedFields.value,
  { title: '操作', key: 'actions', width: 85, fixed: 'right', align: 'right', render: r => actionButton('详情', ArrowUpRight, () => openDetail(r)) },
])
const recordScrollWidth = computed(() => visibleRecordColumns.value.reduce((sum, c) => sum + (typeof c.width === 'number' ? c.width : 140), 0))
const recordFieldOptions = recordColumns.map(({ title, key }) => ({ label: title, value: key }))

</script>

<template>
  <div ref="layout" class="view-stack requests-page">
    <DataWorkspace aria-label="请求记录">
      <template #toolbar>
        <UsageFilters>
          <template #actions>
            <div class="row-actions">
              <n-button :loading="exportBusy" aria-label="导出请求记录" title="导出请求记录" @click="exportCsv"><template #icon><n-icon :component="Download" /></template><span class="filter-action-label">导出</span></n-button>
              <n-popover trigger="click" placement="bottom-end">
                <template #trigger><n-button aria-label="选择显示字段" :title="compact ? '显示字段' : '显示列'"><template #icon><n-icon :component="AdjustmentsHorizontal" /></template><span class="filter-action-label">显示列</span></n-button></template>
                <n-checkbox-group v-model:value="requestFields" :min="1" class="column-options"><n-checkbox v-for="item in recordFieldOptions" :key="item.value" :value="item.value" :label="item.label" /></n-checkbox-group>
              </n-popover>
            </div>
          </template>
        </UsageFilters>
      </template>
      <n-data-table v-if="!compact" :columns="visibleRecordColumns" :data="records" :loading="loading" :bordered="false" :scroll-x="recordScrollWidth" size="small" :row-key="(r: UsageRecord) => r.id">
        <template #empty><n-empty description="暂无请求记录" /></template>
      </n-data-table>
      <n-spin v-else :show="loading">
        <ul v-if="records.length" class="compact-list request-list">
          <li v-for="row in records" :key="row.id" class="compact-record">
            <div class="compact-record-head">
              <time v-if="timeField">{{ date(row.ts) }}</time>
              <FieldValue v-if="resultField" :field="resultField" :row="row" />
              <n-button size="small" quaternary class="record-detail-action" aria-label="请求详情" @click="openDetail(row)"><template #icon><n-icon :component="ArrowUpRight" /></template>详情</n-button>
            </div>
            <dl v-if="compactFields.length" class="compact-record-fields">
              <div v-for="field in compactFields" :key="field.key" :class="{ 'span-2': ['id', 'model', 'upstreamModel', 'errorReason'].includes(field.key) }">
                <dt>{{ field.title }}</dt><dd><FieldValue :field="field" :row="row" /></dd>
              </div>
            </dl>
          </li>
        </ul>
        <n-empty v-else class="workspace-empty" description="暂无请求记录" />
      </n-spin>
      <template #footer><span>{{ number(total) }} 条</span><n-pagination v-model:page="page" :item-count="total" :page-size="20" :page-slot="compact ? 3 : 5" size="small" /></template>
    </DataWorkspace>
  </div>
</template>
