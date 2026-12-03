<script setup lang="ts">
import { computed, h, onMounted, onUnmounted, ref, type VNodeChild } from 'vue'
import {
  NButton, NIcon, NDataTable, NSpin, NTag, NPagination,
  NPopover, NCheckboxGroup, NCheckbox, NEmpty, useMessage, type DataTableColumns,
} from 'naive-ui'
import { ArrowUpRight, AdjustmentsHorizontal, Download, ListDetails } from '@vicons/tabler'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import UsageFilters from '@/components/usage/UsageFilters.vue'
import RequestDetail from '@/components/requests/RequestDetail.vue'
import { exportRequests } from '@/api/usage'
import { date, shortDate, duration, number, money } from '@/utils/format'
import { errorLabel, requestResult } from '@/utils/request-status'
import { actionButton } from '@/composables/useTableActions'
import { useElementWidth } from '@/composables/useElementWidth'
import { useConsoleStore } from '@/store/console'
import type { UsageRecord } from '@/types'

const message = useMessage()
const { records, total, page, loading, requestFields, query } = useConsoleStore()

const exportBusy = ref(false)
const layout = ref<HTMLElement | null>(null)
const width = useElementWidth(layout)
const compact = computed(() => width.value > 0 && width.value < 700)
const canInlineInspect = computed(() => width.value === 0 || width.value >= 1060)

const detailOpen = ref(false)
const selectedRecord = ref<UsageRecord | null>(null)

const selectedIndex = computed(() => (
  selectedRecord.value ? records.value.findIndex(r => r.id === selectedRecord.value?.id) : -1
))

function openDetail(record: UsageRecord) {
  selectedRecord.value = record
  detailOpen.value = true
}

function stepRecord(delta: number) {
  const nextIdx = selectedIndex.value + delta
  const target = records.value[nextIdx]
  if (target) selectedRecord.value = target
}

function onKeydown(event: KeyboardEvent) {
  if (!detailOpen.value || !canInlineInspect.value) return
  if (document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return
  if (event.key === 'Escape') {
    detailOpen.value = false
  } else if (event.key === 'ArrowDown' && selectedIndex.value >= 0 && selectedIndex.value < records.value.length - 1) {
    event.preventDefault()
    stepRecord(1)
  } else if (event.key === 'ArrowUp' && selectedIndex.value > 0) {
    event.preventDefault()
    stepRecord(-1)
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))

async function exportCsv() {
  if (exportBusy.value) return
  exportBusy.value = true
  try {
    await exportRequests(query.value)
    message.success('已导出')
  } catch (e) {
    message.error((e as Error).message)
  } finally {
    exportBusy.value = false
  }
}

type RecordField = {
  title: string
  key: string
  width?: number
  minWidth?: number
  align?: 'left' | 'right' | 'center'
  ellipsis?: { tooltip: true }
  render: (record: UsageRecord) => VNodeChild
}

// 一列一种数据：可变长文本列采用 minWidth 自动伸缩占满宽屏，定长数值/时间/标签列采用紧凑固定宽度并对齐
const recordColumns: RecordField[] = [
  { title: '请求 ID', key: 'id', minWidth: 210, ellipsis: { tooltip: true }, render: r => h('code', { class: 'req-id-code' }, r.id || '—') },
  { title: '时间', key: 'ts', width: 132, render: r => h('span', { title: date(r.ts) }, shortDate(r.ts)) },
  { title: '渠道', key: 'providerName', minWidth: 128, ellipsis: { tooltip: true }, render: r => r.providerName || '—' },
  { title: '密钥名称', key: 'keyName', minWidth: 128, ellipsis: { tooltip: true }, render: r => r.keyName || '—' },
  { title: '模型', key: 'model', minWidth: 172, ellipsis: { tooltip: true }, render: r => h('code', { class: 'model-inline-code' }, r.model || '—') },
  { title: '上游模型', key: 'upstreamModel', minWidth: 180, ellipsis: { tooltip: true }, render: r => r.upstreamModel || '—' },
  {
    title: '结果',
    key: 'ok',
    width: 78,
    render: r => h(
      NTag,
      { type: r.ok ? 'success' : r.errorCode === 'client_disconnected' ? 'warning' : 'error', size: 'small', bordered: false },
      { default: () => requestResult(r) },
    ),
  },
  { title: '状态码', key: 'status', width: 76, align: 'right', render: r => r.status ?? '—' },
  { title: '耗时', key: 'durationMs', width: 88, align: 'right', render: r => duration(r.durationMs) },
  { title: '首字延迟', key: 'firstTokenMs', width: 94, align: 'right', render: r => duration(r.firstTokenMs) },
  { title: '输入 Tokens', key: 'promptTokens', width: 110, align: 'right', render: r => number(r.promptTokens) },
  { title: '输出 Tokens', key: 'completionTokens', width: 110, align: 'right', render: r => number(r.completionTokens) },
  { title: '推理 Tokens', key: 'reasoningTokens', width: 110, align: 'right', render: r => number(r.reasoningTokens) },
  { title: '缓存读取 Tokens', key: 'cachedTokens', width: 132, align: 'right', render: r => number(r.cachedTokens) },
  { title: '缓存写入 Tokens', key: 'cacheWriteTokens', width: 132, align: 'right', render: r => number(r.cacheWriteTokens) },
  { title: '总 Tokens', key: 'totalTokens', width: 102, align: 'right', render: r => number(r.totalTokens) },
  { title: '费用（USD）', key: 'cost', width: 108, align: 'right', render: r => money(r.cost) },
  { title: '流式', key: 'stream', width: 68, align: 'center', render: r => r.stream ? '是' : '否' },
  { title: '客户端 IP', key: 'client', width: 132, render: r => r.client ?? '—' },
  { title: '错误码', key: 'errorCode', minWidth: 150, ellipsis: { tooltip: true }, render: r => r.errorCode ?? '—' },
  { title: '错误原因', key: 'errorReason', minWidth: 136, ellipsis: { tooltip: true }, render: r => errorLabel(r.errorCode, r.status) },
  { title: '来源', key: 'source', width: 88, render: r => r.source === 'probe' ? '模型检测' : r.source === 'playground' ? '在线调试' : '客户端' },
  { title: '尝试次数', key: 'attempts', width: 86, align: 'right', render: r => r.attempts?.length || '—' },
]

const selectedFields = computed(() => recordColumns.filter(field => requestFields.value.includes(field.key)))
const timeField = computed(() => selectedFields.value.find(field => field.key === 'ts'))
const resultField = computed(() => selectedFields.value.find(field => field.key === 'ok'))
const compactFields = computed(() => selectedFields.value.filter(field => field.key !== 'ts' && field.key !== 'ok'))
const FieldValue = ({ field, row }: { field: RecordField; row: UsageRecord }) => field.render(row)

const visibleRecordColumns = computed<DataTableColumns<UsageRecord>>(() => [
  ...selectedFields.value,
  { title: '操作', key: 'actions', width: 78, fixed: 'right', align: 'right', render: r => actionButton('详情', ArrowUpRight, () => openDetail(r)) },
])

const recordScrollWidth = computed(() => visibleRecordColumns.value.reduce((sum, c) => {
  const col = c as { width?: number; minWidth?: number }
  return sum + (col.width ?? col.minWidth ?? 120)
}, 0))

const defaultRequestFields = ['ts', 'providerName', 'keyName', 'model', 'ok', 'durationMs', 'totalTokens']
const recordFieldOptions = recordColumns.map(({ title, key }) => ({ label: title, value: key }))
const isDefaultColumns = computed(() => (
  requestFields.value.length === defaultRequestFields.length
  && defaultRequestFields.every(k => requestFields.value.includes(k))
))
function resetColumns() {
  requestFields.value = [...defaultRequestFields]
}

function rowProps(row: UsageRecord) {
  return {
    class: detailOpen.value && selectedRecord.value?.id === row.id ? 'is-selected-row' : 'clickable-row',
    onClick: (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('button, a')) return
      openDetail(row)
    },
  }
}
</script>

<template>
  <div ref="layout" class="view-stack requests-page">
    <DataWorkspace aria-label="请求记录">
      <template #toolbar>
        <UsageFilters>
          <template #actions>
            <div class="row-actions">
              <n-button :loading="exportBusy" aria-label="导出请求记录" title="导出 CSV" @click="exportCsv">
                <template #icon><n-icon :component="Download" /></template>
                <span class="filter-action-label">导出</span>
              </n-button>
              <n-popover trigger="click" placement="bottom-end">
                <template #trigger>
                  <n-button aria-label="选择显示字段" :title="compact ? '显示字段' : '显示列'">
                    <template #icon><n-icon :component="AdjustmentsHorizontal" /></template>
                    <span class="filter-action-label">显示列</span>
                  </n-button>
                </template>
                <div class="column-popover-panel">
                  <div class="column-pop-head">
                    <strong>自定义显示列 ({{ requestFields.length }})</strong>
                    <button v-if="!isDefaultColumns" type="button" class="inline-copy-link" @click="resetColumns">恢复默认</button>
                  </div>
                  <n-checkbox-group v-model:value="requestFields" :min="1" class="column-options">
                    <n-checkbox v-for="item in recordFieldOptions" :key="item.value" :value="item.value" :label="item.label" />
                  </n-checkbox-group>
                </div>
              </n-popover>
            </div>
          </template>
        </UsageFilters>
      </template>

      <n-data-table
        v-if="!compact"
        :columns="visibleRecordColumns"
        :data="records"
        :loading="loading"
        :bordered="false"
        :scroll-x="recordScrollWidth"
        :row-props="rowProps"
        size="small"
        :row-key="(r: UsageRecord) => r.id"
      >
        <template #empty>
          <n-empty description="暂无符合筛选条件的请求记录">
            <template #icon><n-icon :component="ListDetails" /></template>
          </n-empty>
        </template>
      </n-data-table>

      <n-spin v-else :show="loading">
        <ul v-if="records.length" class="compact-list request-list">
          <li v-for="row in records" :key="row.id" class="compact-record">
            <div class="compact-record-head">
              <time v-if="timeField">{{ shortDate(row.ts) }}</time>
              <FieldValue v-if="resultField" :field="resultField" :row="row" />
              <n-button size="small" quaternary class="record-detail-action" aria-label="请求详情" @click="openDetail(row)">
                <template #icon><n-icon :component="ArrowUpRight" /></template>详情
              </n-button>
            </div>
            <dl v-if="compactFields.length" class="compact-record-fields">
              <div v-for="field in compactFields" :key="field.key" :class="{ 'span-2': ['id', 'model', 'upstreamModel', 'errorReason'].includes(field.key) }">
                <dt>{{ field.title }}</dt>
                <dd><FieldValue :field="field" :row="row" /></dd>
              </div>
            </dl>
          </li>
        </ul>
        <n-empty v-else class="workspace-empty" description="暂无请求记录">
          <template #icon><n-icon :component="ListDetails" /></template>
        </n-empty>
      </n-spin>

      <template #footer>
        <span>共 {{ number(total) }} 条记录</span>
        <span v-if="!compact && records.length" class="muted">点击任意行可在右侧检视详情（↑↓ 翻阅）</span>
        <n-pagination v-model:page="page" :item-count="total" :page-size="20" :page-slot="compact ? 3 : 5" size="small" />
      </template>

      <template v-if="canInlineInspect && detailOpen && selectedRecord" #inspector>
        <RequestDetail
          inline
          :show="detailOpen"
          :record="selectedRecord"
          :has-prev="selectedIndex > 0"
          :has-next="selectedIndex >= 0 && selectedIndex < records.length - 1"
          @update:show="detailOpen = $event"
          @prev="stepRecord(-1)"
          @next="stepRecord(1)"
        />
      </template>
    </DataWorkspace>

    <RequestDetail
      v-if="!canInlineInspect && detailOpen"
      :show="detailOpen"
      :record="selectedRecord"
      @update:show="detailOpen = $event"
    />
  </div>
</template>
