<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import {
  NButton, NIcon, NInput, NSelect, NSwitch, NEmpty,
  NPagination, NSpin, NTag,
} from 'naive-ui'
import { Plus, Pencil, Search, Key, ChartBar, Coin, Activity, RotateClockwise } from '@vicons/tabler'
import MetricStrip from '@/components/ui/MetricStrip.vue'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import AdaptiveDataTable from '@/components/ui/AdaptiveDataTable.vue'
import CellPopover from '@/components/ui/CellPopover.vue'
import TableColumnPicker from '@/components/ui/TableColumnPicker.vue'
import KeyQuotaCell from '@/components/keys/KeyQuotaCell.vue'
import { updateKey, deleteKey } from '@/api/keys'
import { date, shortDate, number, money } from '@/utils/format'
import { useConsoleStore } from '@/store/console'
import { preference } from '@/store/preferences'
import { useTableActions } from '@/composables/useTableActions'
import { useElementWidth } from '@/composables/useElementWidth'
import { useListSort } from '@/composables/useListSort'
import { useTableColumns, type TableField } from '@/composables/useTableColumns'
import type { ApiKey } from '@/types'

const emit = defineEmits<{ edit: [ApiKey | null] }>()
const { data, now, loading, pending } = useConsoleStore()
const { run, actionButton, deleteButton } = useTableActions()

const search = ref('')
const keyState = preference<string | null>('keyState', null)
const editKey = (key: ApiKey | null) => emit('edit', key)
const layout = ref<HTMLElement | null>(null)
const width = useElementWidth(layout)
const compact = computed(() => width.value > 0 && width.value < 860)
const page = ref(1)
const pageSize = 12

const isExpired = (k: ApiKey) => Boolean(k.expiresAt && k.expiresAt <= now.value)
const isExpiringSoon = (k: ApiKey) => Boolean(k.expiresAt && k.expiresAt > now.value && k.expiresAt - now.value < 7 * 86400_000)

const activeKeysCount = computed(() => data.value.keys.filter(k => k.enabled && !isExpired(k)).length)
const dailyUsage = computed(() => data.value.keys.flatMap(k => k.usage ? [k.usage.daily] : []))
const todayRequests = computed(() => dailyUsage.value.length || !data.value.keys.length ? dailyUsage.value.reduce((sum, u) => sum + u.requests, 0) : null)
const todayCost = computed(() => dailyUsage.value.length || !data.value.keys.length ? dailyUsage.value.reduce((sum, u) => sum + u.cost, 0) : null)
const activeInflight = computed(() => data.value.keys.reduce((sum, k) => sum + (k.active || 0), 0))

const filteredKeys = computed(() => {
  const query = search.value.trim().toLowerCase(), state = keyState.value
  return data.value.keys.filter(k => (
    (!query || `${k.name} ${k.prefix}`.toLowerCase().includes(query)) &&
    (!state || (state === 'expired' ? isExpired(k) : state === 'enabled' ? k.enabled && !isExpired(k) : !k.enabled))
  ))
})
const { sort, options: sortOptions, sorted } = useListSort(filteredKeys, [
  { key: 'name', label: '名称', value: k => k.name },
  { key: 'used', label: '已用请求', value: k => k.used },
  { key: 'dailyUsed', label: '今日请求', value: k => k.usage?.daily.requests },
  { key: 'dailyCost', label: '今日已知费用', value: k => k.usage?.daily.cost },
  { key: 'active', label: '进行中并发', value: k => k.active },
  { key: 'expiresAt', label: '到期时间', value: k => k.expiresAt },
])

const pageCount = computed(() => Math.max(1, Math.ceil(filteredKeys.value.length / pageSize)))
const visibleKeys = computed(() => sorted.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch([search, keyState, sort], () => { page.value = 1 })
watch(pageCount, count => { if (page.value > count) page.value = count })

const KeyToggle = ({ item: k }: { item: ApiKey }) => h(NSwitch, {
  size: 'small',
  value: k.enabled,
  loading: pending.value.has(k.id),
  'aria-label': `启用 ${k.name}`,
  onUpdateValue: enabled => run(k.id, () => updateKey(k.id, { enabled })),
})

const KeyActions = ({ item: k }: { item: ApiKey }) => h('div', { class: 'cell-actions' }, [
  actionButton('编辑', Pencil, () => editKey(k), pending.value.has(k.id)),
  deleteButton(k.id, () => deleteKey(k.id), pending.value.has(k.id), k.name),
])

const providerNames = computed(() => new Map(data.value.providers.map(p => [p.id, p.name])))
const scopeDetails = (label: string, text: string, items: string[]) => h(CellPopover, { label }, {
  trigger: () => h('span', { class: 'scope-chip scope-more' }, text),
  default: () => h('ul', { class: 'popover-text-list' }, items.map((item, index) => h('li', { key: index }, item))),
})
const KeyChannels = ({ item: k }: { item: ApiKey }) => {
  const names = k.providerIds.map(id => providerNames.value.get(id) ?? '已删除')
  const pill = (label: string) => h('span', { class: 'scope-chip', title: label }, label)
  return h('div', { class: 'scope-pills' }, [
    ...(names.length ? names.slice(0, 2).map(pill) : [h('span', { class: 'muted' }, '无可用渠道')]),
    names.length > 2 ? scopeDetails(`${k.name}：全部授权渠道`, `+${names.length - 2}`, names) : null,
  ])
}
const KeyModels = ({ item: k, summary }: { item: ApiKey; summary?: boolean }) => {
  const models = k.modelAllowlist ?? []
  return models.length
    ? scopeDetails(`${k.name}：模型白名单`, summary ? `模型白名单 · ${number(models.length)}` : `${number(models.length)} 个模型`, models)
    : h('span', { class: 'cell-subtext' }, summary ? '模型不限' : '不限')
}

const KeyFlow = ({ item: k }: { item: ApiKey }) => h('div', { class: 'stacked-cell' }, [
  h('span', { class: 'cell-primary-num' }, `${number(k.active)} / ${k.concurrency ? number(k.concurrency) : '不限'}`),
  h('span', { class: 'cell-subtext' }, k.rpm ? `${number(k.rpm)} 次/分钟` : '每分钟不限'),
])

const expiryCell = (k: ApiKey) => {
  if (!k.expiresAt) return h('span', { class: 'muted' }, '长期有效')
  if (isExpired(k)) return h('div', { class: 'expiry-values' }, [
    h(NTag, { size: 'small', bordered: false, type: 'error' }, { default: () => '已过期' }),
    h('time', { title: date(k.expiresAt) }, shortDate(k.expiresAt)),
  ])
  return h('span', { class: isExpiringSoon(k) ? 'text-warning' : undefined, title: date(k.expiresAt) }, shortDate(k.expiresAt))
}

const keyTooltip = (k: ApiKey) => `${k.prefix} · 最近调用：${k.lastUsedAt ? date(k.lastUsedAt) : '尚未使用'}`
const KeyLifetime = ({ item: k }: { item: ApiKey }) => h('div', { class: 'stacked-cell key-lifetime' }, [
  h('span', { class: 'cell-primary-num' }, `${number(k.used)} / ${k.requestLimit ? number(k.requestLimit) : '不限'}`),
  h('div', { class: 'cell-subtext' }, [expiryCell(k)]),
])

const defaultFields = ['prefix', 'enabled', 'channels', 'dailyRequests', 'dailyCost', 'dailyQuota', 'expiresAt']
const unlimited = (limit?: number) => limit ? number(limit) : '不限'
const keyFields: TableField<ApiKey>[] = [
  { title: '名称', key: 'name', required: true, minWidth: 104, ellipsis: { tooltip: true }, render: k => h('strong', { class: 'provider-name' }, k.name) },
  { title: '密钥前缀', key: 'prefix', width: 140, render: k => h('code', { class: 'key-prefix-code', title: k.prefix }, k.prefix) },
  { title: '启用', key: 'enabled', width: 64, align: 'center', render: k => h(KeyToggle, { item: k }) },
  { title: '可用渠道', key: 'channels', width: 128, render: k => h(KeyChannels, { item: k }) },
  { title: '模型白名单', key: 'models', width: 112, render: k => h(KeyModels, { item: k }) },
  { title: '当前并发', key: 'active', width: 82, align: 'right', render: k => number(k.active) },
  { title: '并发上限', key: 'concurrency', width: 82, align: 'right', render: k => unlimited(k.concurrency) },
  { title: '每分钟上限', key: 'rpm', width: 96, align: 'right', render: k => unlimited(k.rpm) },
  { title: '今日请求', key: 'dailyRequests', width: 80, align: 'right', render: k => number(k.usage?.daily.requests) },
  { title: '今日费用', key: 'dailyCost', width: 106, align: 'right', render: k => k.usage?.daily.unknownCost ? '费用不全' : money(k.usage?.daily.cost) },
  { title: '日配额进度', key: 'dailyQuota', width: 104, render: k => h(KeyQuotaCell, { item: k, meterOnly: true }) },
  { title: '已用请求', key: 'used', width: 84, align: 'right', render: k => number(k.used) },
  { title: '请求上限', key: 'requestLimit', width: 84, align: 'right', render: k => unlimited(k.requestLimit) },
  { title: '到期时间', key: 'expiresAt', width: 132, render: k => !k.expiresAt ? '长期有效' : h('time', {
    class: isExpired(k) ? 'text-danger' : isExpiringSoon(k) ? 'text-warning' : undefined,
    title: isExpired(k) ? `${date(k.expiresAt)}（已过期）` : date(k.expiresAt),
  }, shortDate(k.expiresAt)) },
  { title: '最近调用', key: 'lastUsedAt', width: 132, render: k => h('time', { title: date(k.lastUsedAt) }, shortDate(k.lastUsedAt)) },
  { title: '操作', key: 'actions', required: true, width: 124, fixed: 'right', align: 'right', render: k => h(KeyActions, { item: k }) },
]
const { columns: keyColumns, selection: keyColumnSelection, options: keyColumnOptions } = useTableColumns('keyColumns', keyFields, defaultFields)
</script>

<template>
  <div ref="layout" class="view-stack keys-page">
    <DataWorkspace aria-label="密钥列表">
      <template #summary>
        <MetricStrip
          label="密钥概览"
          :items="[
            { label: '有效密钥', value: number(activeKeysCount), total: number(data.keys.length), icon: Key, tone: 'accent' },
            { label: '今日请求', value: number(todayRequests), icon: ChartBar },
            { label: '今日已知费用', value: money(todayCost), icon: Coin },
            { label: '进行中并发', value: number(activeInflight), icon: Activity, tone: activeInflight ? 'positive' : undefined },
          ]"
        />
      </template>

      <template #toolbar>
        <div class="content-toolbar registry-toolbar keys-toolbar">
          <div class="toolbar-controls">
            <n-input
              v-model:value="search"
              clearable
              placeholder="搜索密钥名称或前缀…"
              class="search-input"
              :input-props="{ autocomplete: 'off', 'aria-label': '搜索密钥' }"
            >
              <template #prefix><n-icon :component="Search" /></template>
            </n-input>
            <n-select
              v-model:value="keyState"
              clearable
              :options="[
                { label: '启用', value: 'enabled' },
                { label: '停用', value: 'disabled' },
                { label: '已过期', value: 'expired' },
              ]"
              placeholder="全部状态"
              class="compact-select"
              aria-label="筛选密钥状态"
            />
            <n-select v-model:value="sort" class="list-sort-select" :options="sortOptions" clearable placeholder="排序" aria-label="密钥排序" />
            <n-button v-if="search.trim() || keyState" quaternary size="small" @click="search = ''; keyState = null">
              <template #icon><n-icon :component="RotateClockwise" /></template>重置
            </n-button>
          </div>
          <div class="toolbar-right-actions">
            <TableColumnPicker v-if="!compact" v-model="keyColumnSelection" :options="keyColumnOptions" :defaults="defaultFields" label="选择密钥显示列" />
            <n-button type="primary" :disabled="!data.providers.length" @click="editKey(null)">
              <template #icon><n-icon :component="Plus" /></template>生成 API Key
            </n-button>
          </div>
        </div>
      </template>

      <AdaptiveDataTable
        v-if="!compact"
        class="keys-table"
        :columns="keyColumns"
        :data="visibleKeys"
        :loading="loading"
        :bordered="false"
        size="small"
        :row-key="(k: ApiKey) => k.id"
      >
        <template #empty>
          <n-empty :description="data.keys.length ? '无匹配密钥' : '暂无密钥'">
            <template #icon><n-icon :component="Key" /></template>
            <template #extra>
              <n-button size="small" :disabled="!data.providers.length" @click="data.keys.length ? (search = '', keyState = null) : editKey(null)">
                {{ data.keys.length ? '清除筛选' : '生成 API Key' }}
              </n-button>
            </template>
          </n-empty>
        </template>
      </AdaptiveDataTable>

      <n-spin v-else :show="loading">
        <ul v-if="visibleKeys.length" class="compact-list key-list">
          <li v-for="item in visibleKeys" :key="item.id" class="compact-record">
            <div class="compact-record-head"><strong>{{ item.name }}</strong><KeyToggle :item="item" /></div>
            <code class="key-prefix-code" :title="keyTooltip(item)">{{ item.prefix }}</code>
            <dl class="compact-record-fields">
              <div><dt>授权范围</dt><dd class="key-scope-cell"><KeyChannels :item="item" /><KeyModels :item="item" :summary="true" /></dd></div>
              <div><dt>并发 / 速率</dt><dd><KeyFlow :item="item" /></dd></div>
              <div><dt>今日用量 / 配额</dt><dd><KeyQuotaCell :item="item" /></dd></div>
              <div><dt>累计请求 / 效期</dt><dd><KeyLifetime :item="item" /></dd></div>
            </dl>
            <KeyActions :item="item" />
          </li>
        </ul>
        <n-empty v-else class="workspace-empty" :description="data.keys.length ? '无匹配密钥' : '暂无密钥'">
          <template #icon><n-icon :component="Key" /></template>
          <template #extra>
            <n-button size="small" :disabled="!data.providers.length" @click="data.keys.length ? (search = '', keyState = null) : editKey(null)">
              {{ data.keys.length ? '清除筛选' : '生成 API Key' }}
            </n-button>
          </template>
        </n-empty>
      </n-spin>

      <template #footer>
        <span>共 {{ number(filteredKeys.length) }} 个密钥</span>
        <span><i class="status-dot" aria-hidden="true" />{{ number(activeKeysCount) }} 个有效</span>
        <n-pagination v-if="pageCount > 1" v-model:page="page" :page-count="pageCount" :page-slot="compact ? 3 : 5" size="small" />
      </template>
    </DataWorkspace>
  </div>
</template>
