<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import {
  NButton, NIcon, NInput, NSelect, NDataTable, NSwitch, NEmpty,
  NPagination, NSpin, NTag, type DataTableColumns,
} from 'naive-ui'
import { Plus, Pencil, Search, Key, ChartBar, Coin, Activity, RotateClockwise } from '@vicons/tabler'
import MetricStrip from '@/components/ui/MetricStrip.vue'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import { updateKey, deleteKey } from '@/api/keys'
import { date, shortDate, number, money } from '@/utils/format'
import { useConsoleStore } from '@/store/console'
import { preference } from '@/store/preferences'
import { useTableActions } from '@/composables/useTableActions'
import { useElementWidth } from '@/composables/useElementWidth'
import type { ApiKey } from '@/types'

const emit = defineEmits<{ edit: [ApiKey | null] }>()
const { data, now, loading, pending } = useConsoleStore()
const { run, actionButton, deleteButton } = useTableActions()

const search = ref('')
const keyState = preference<string | null>('keyState', null)
const editKey = (key: ApiKey | null) => emit('edit', key)
const layout = ref<HTMLElement | null>(null)
const width = useElementWidth(layout)
const compact = computed(() => width.value > 0 && width.value < 720)
const page = ref(1)
const pageSize = 12

const isExpired = (k: ApiKey) => Boolean(k.expiresAt && k.expiresAt <= now.value)
const isExpiringSoon = (k: ApiKey) => Boolean(k.expiresAt && k.expiresAt > now.value && k.expiresAt - now.value < 7 * 86400_000)

const activeKeysCount = computed(() => data.value.keys.filter(k => k.enabled && !isExpired(k)).length)
const todayRequests = computed(() => data.value.keys.reduce((sum, k) => sum + (k.usage?.daily.requests || 0), 0))
const todayCost = computed(() => data.value.keys.reduce((sum, k) => sum + (k.usage?.daily.cost || 0), 0))
const activeInflight = computed(() => data.value.keys.reduce((sum, k) => sum + (k.active || 0), 0))

const filteredKeys = computed(() => data.value.keys.filter(k => (
  (!search.value.trim() || `${k.name} ${k.prefix}`.toLowerCase().includes(search.value.trim().toLowerCase())) &&
  (!keyState.value || (keyState.value === 'expired' ? isExpired(k) : keyState.value === 'enabled' ? k.enabled && !isExpired(k) : !k.enabled))
)))

const pageCount = computed(() => Math.max(1, Math.ceil(filteredKeys.value.length / pageSize)))
const visibleKeys = computed(() => filteredKeys.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch([search, keyState], () => { page.value = 1 })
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

const channelNames = (k: ApiKey) => k.providerIds.map(id => data.value.providers.find(p => p.id === id)?.name || '已删除').join('、') || '—'

const keyUsageFields = [
  { title: '已用请求', key: 'used', width: 96, align: 'right' as const, sorter: (a: ApiKey, b: ApiKey) => a.used - b.used, render: (k: ApiKey) => number(k.used) },
  { title: '请求上限', key: 'requestLimit', width: 92, align: 'right' as const, render: (k: ApiKey) => k.requestLimit ? number(k.requestLimit) : '不限' },
  { title: '每分钟上限', key: 'rpm', width: 100, align: 'right' as const, render: (k: ApiKey) => k.rpm ? number(k.rpm) : '不限' },
  { title: '今日请求', key: 'dailyUsed', width: 96, align: 'right' as const, sorter: (a: ApiKey, b: ApiKey) => (a.usage?.daily.requests || 0) - (b.usage?.daily.requests || 0), render: (k: ApiKey) => number(k.usage?.daily.requests) },
  { title: '今日费用', key: 'dailyCost', width: 108, align: 'right' as const, sorter: (a: ApiKey, b: ApiKey) => (a.usage?.daily.cost || 0) - (b.usage?.daily.cost || 0), render: (k: ApiKey) => k.usage?.daily.unknownCost ? '未知' : money(k.usage?.daily.cost) },
  { title: '进行中', key: 'active', width: 82, align: 'right' as const, sorter: (a: ApiKey, b: ApiKey) => (a.active || 0) - (b.active || 0), render: (k: ApiKey) => number(k.active) },
]

const expiryCell = (k: ApiKey) => {
  if (!k.expiresAt) return h('span', { class: 'muted' }, '长期有效')
  if (isExpired(k)) return h(NTag, { size: 'small', bordered: false, type: 'error', title: date(k.expiresAt) }, { default: () => '已过期' })
  return h('span', { class: isExpiringSoon(k) ? 'text-warning' : undefined, title: date(k.expiresAt) }, shortDate(k.expiresAt))
}

const keyTooltip = (k: ApiKey) => `${k.prefix} · 最近调用：${k.lastUsedAt ? date(k.lastUsedAt) : '尚未使用'}`

// 严格遵守“一列一种数据”，名称与可用渠道使用 minWidth 自适应伸缩，数值列紧凑右对齐
const keyColumns: DataTableColumns<ApiKey> = [
  { title: '名称', key: 'name', minWidth: 148, ellipsis: { tooltip: true }, sorter: (a, b) => a.name.localeCompare(b.name, 'zh-CN'), render: k => h('span', { class: 'provider-name' }, k.name) },
  { title: '密钥', key: 'prefix', width: 176, render: k => h('code', { class: 'key-prefix-code', title: keyTooltip(k) }, k.prefix) },
  { title: '状态', key: 'enabled', width: 74, align: 'center', render: k => h(KeyToggle, { item: k }) },
  { title: '可用渠道', key: 'providerIds', minWidth: 168, ellipsis: { tooltip: true }, render: channelNames },
  ...keyUsageFields,
  { title: '到期时间', key: 'expiresAt', width: 144, sorter: (a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity), render: expiryCell },
  { title: '操作', key: 'actions', width: 108, fixed: 'right', align: 'right', render: k => h(KeyActions, { item: k }) },
]
</script>

<template>
  <div ref="layout" class="view-stack keys-page">
    <DataWorkspace aria-label="密钥列表">
      <template #summary>
        <MetricStrip
          label="密钥概览"
          :items="[
            { label: '有效密钥', value: number(activeKeysCount), total: number(data.keys.length), icon: Key, tone: 'accent', sub: data.keys.length ? '启用且在有效期内的客户端凭证' : '尚未创建客户端密钥' },
            { label: '今日请求', value: number(todayRequests), icon: ChartBar, sub: '北京时间今日零点起累计调用' },
            { label: '今日费用', value: money(todayCost), icon: Coin, sub: '按上游已返回成本字段汇总' },
            { label: '进行中并发', value: number(activeInflight), icon: Activity, tone: activeInflight ? 'positive' : undefined, sub: '当前正在响应的活跃连接数' },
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
            <n-button v-if="search.trim() || keyState" quaternary size="small" @click="search = ''; keyState = null">
              <template #icon><n-icon :component="RotateClockwise" /></template>重置
            </n-button>
          </div>
          <n-button type="primary" :disabled="!data.providers.length" @click="editKey(null)">
            <template #icon><n-icon :component="Plus" /></template>生成 API Key
          </n-button>
        </div>
      </template>

      <n-data-table
        v-if="!compact"
        :columns="keyColumns"
        :data="visibleKeys"
        :loading="loading"
        :bordered="false"
        :scroll-x="1372"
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
      </n-data-table>

      <n-spin v-else :show="loading">
        <ul v-if="visibleKeys.length" class="compact-list key-list">
          <li v-for="item in visibleKeys" :key="item.id" class="compact-record">
            <div class="compact-record-head"><strong>{{ item.name }}</strong><KeyToggle :item="item" /></div>
            <code class="key-prefix-code" :title="item.prefix">{{ item.prefix }}</code>
            <dl class="compact-record-fields">
              <div><dt>可用渠道</dt><dd>{{ channelNames(item) }}</dd></div>
              <div><dt>到期时间</dt><dd>{{ date(item.expiresAt) }}</dd></div>
            </dl>
            <div class="key-record-controls">
              <details>
                <summary>额度与用量</summary>
                <dl class="compact-record-fields">
                  <div v-for="field in keyUsageFields" :key="field.key">
                    <dt>{{ field.title }}</dt>
                    <dd>{{ field.render(item) }}</dd>
                  </div>
                </dl>
              </details>
              <KeyActions :item="item" />
            </div>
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
