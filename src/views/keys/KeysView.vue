<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import { NButton, NIcon, NInput, NSelect, NDataTable, NSwitch, NEmpty, NPagination, NSpin, type DataTableColumns } from 'naive-ui'
import { Plus, Pencil, Search, Key, ChartBar, Coin, Activity } from '@vicons/tabler'
import MetricStrip from '@/components/ui/MetricStrip.vue'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import { updateKey, deleteKey } from '@/api/keys'
import { date, number, money } from '@/utils/format'
import { useConsoleStore } from '@/store/console'
import { preference } from '@/store/preferences'
import { useTableActions } from '@/composables/useTableActions'
import { useElementWidth } from '@/composables/useElementWidth'
import type { ApiKey } from '@/types'

const emit = defineEmits<{ edit: [ApiKey | null] }>()
const { data, now, loading, pending } = useConsoleStore()
const { run, actionButton, deleteButton } = useTableActions()
const search = ref(''), keyState = preference<string | null>('keyState', null)
const editKey = (key: ApiKey | null) => emit('edit', key)
const layout = ref<HTMLElement | null>(null), width = useElementWidth(layout)
const compact = computed(() => width.value > 0 && width.value < 680)
const page = ref(1), pageSize = 12

const activeKeysCount = computed(() => data.value.keys.filter(k => k.enabled && (!k.expiresAt || k.expiresAt > now.value)).length)
const todayRequests = computed(() => data.value.keys.reduce((sum, k) => sum + (k.usage?.daily.requests || 0), 0))
const todayCost = computed(() => data.value.keys.reduce((sum, k) => sum + (k.usage?.daily.cost || 0), 0))
const activeInflight = computed(() => data.value.keys.reduce((sum, k) => sum + (k.active || 0), 0))

const filteredKeys = computed(() => data.value.keys.filter(k => (
  (!search.value || (k.name + ' ' + k.prefix).toLowerCase().includes(search.value.toLowerCase())) &&
  (!keyState.value || (keyState.value === 'expired' ? Boolean(k.expiresAt && k.expiresAt <= now.value) : keyState.value === 'enabled' ? k.enabled && (!k.expiresAt || k.expiresAt > now.value) : !k.enabled))
)))

const pageCount = computed(() => Math.max(1, Math.ceil(filteredKeys.value.length / pageSize)))
const visibleKeys = computed(() => filteredKeys.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch([search, keyState], () => { page.value = 1 })
watch(pageCount, count => { if (page.value > count) page.value = count })

const KeyToggle = ({ item: k }: { item: ApiKey }) => h(NSwitch, { size: 'small', value: k.enabled, loading: pending.value.has(k.id), 'aria-label': `启用 ${k.name}`, onUpdateValue: enabled => run(k.id, () => updateKey(k.id, { enabled })) })
const KeyActions = ({ item: k }: { item: ApiKey }) => h('div', { class: 'cell-actions' }, [actionButton('编辑', Pencil, () => editKey(k), pending.value.has(k.id)), deleteButton(k.id, () => deleteKey(k.id), pending.value.has(k.id), k.name)])
const channelNames = (k: ApiKey) => k.providerIds.map(id => data.value.providers.find(p => p.id === id)?.name || '已删除').join('、') || '—'
const keyUsageFields = [
  { title: '已用请求', key: 'used', width: 100, render: (k: ApiKey) => number(k.used) },
  { title: '请求上限', key: 'requestLimit', width: 100, render: (k: ApiKey) => k.requestLimit ? number(k.requestLimit) : '不限' },
  { title: '每分钟上限', key: 'rpm', width: 110, render: (k: ApiKey) => k.rpm ? number(k.rpm) : '不限' },
  { title: '今日请求', key: 'dailyUsed', width: 100, render: (k: ApiKey) => number(k.usage?.daily.requests) },
  { title: '今日费用', key: 'dailyCost', width: 115, render: (k: ApiKey) => k.usage?.daily.unknownCost ? '未知' : money(k.usage?.daily.cost) },
  { title: '进行中', key: 'active', width: 84, render: (k: ApiKey) => number(k.active) },
]
const keyColumns: DataTableColumns<ApiKey> = [
  { title: '名称', key: 'name', width: 150, ellipsis: { tooltip: true }, render: k => h('span', { class: 'provider-name' }, k.name) },
  { title: '密钥', key: 'prefix', width: 205, render: k => h('code', { class: 'key-prefix-code' }, k.prefix) },
  { title: '启用', key: 'enabled', width: 80, render: k => h(KeyToggle, { item: k }) },
  { title: '可用渠道', key: 'providerIds', minWidth: 165, ellipsis: { tooltip: true }, render: channelNames },
  ...keyUsageFields,
  { title: '到期时间', key: 'expiresAt', width: 165, render: k => date(k.expiresAt) },
  { title: '操作', key: 'actions', width: 124, fixed: 'right', align: 'right', render: k => h(KeyActions, { item: k }) },
]
</script>

<template>
  <div ref="layout" class="view-stack keys-page">
    <DataWorkspace aria-label="密钥列表">
      <template #summary>
        <MetricStrip label="密钥概览" :items="[
          { label: '有效密钥', value: number(activeKeysCount), total: number(data.keys.length), icon: Key },
          { label: '今日请求', value: number(todayRequests), icon: ChartBar },
          { label: '今日费用', value: money(todayCost), icon: Coin },
          { label: '进行中并发', value: number(activeInflight), icon: Activity },
        ]" />
      </template>
      <template #toolbar>
        <div class="content-toolbar registry-toolbar keys-toolbar">
          <div class="toolbar-controls">
            <n-input v-model:value="search" clearable placeholder="搜索密钥名称或前缀" class="search-input" :input-props="{ autocomplete: 'off', 'aria-label': '搜索密钥' }">
              <template #prefix><n-icon :component="Search" /></template>
            </n-input>
            <n-select v-model:value="keyState" clearable :options="[{ label: '启用', value: 'enabled' }, { label: '停用', value: 'disabled' }, { label: '已过期', value: 'expired' }]" placeholder="全部状态" class="compact-select" aria-label="筛选密钥状态" />
          </div>
          <n-button type="primary" :disabled="!data.providers.length" @click="editKey(null)">
            <template #icon><n-icon :component="Plus" /></template>生成 API Key
          </n-button>
        </div>
      </template>
      <n-data-table v-if="!compact"
        :columns="keyColumns"
        :data="visibleKeys"
        :loading="loading"
        :bordered="false"
        :scroll-x="1480"
        size="small"
        :row-key="(k: ApiKey) => k.id"
      >
        <template #empty>
          <n-empty description="暂无密钥">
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
                  <div v-for="field in keyUsageFields" :key="field.key"><dt>{{ field.title }}</dt><dd>{{ field.render(item) }}</dd></div>
                </dl>
              </details>
              <KeyActions :item="item" />
            </div>
          </li>
        </ul>
        <n-empty v-else class="workspace-empty" :description="data.keys.length ? '无匹配密钥' : '暂无密钥'">
          <template #extra><n-button size="small" :disabled="!data.providers.length" @click="data.keys.length ? (search = '', keyState = null) : editKey(null)">{{ data.keys.length ? '清除筛选' : '生成 API Key' }}</n-button></template>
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

<style scoped>
:deep(.key-prefix-code) { color: #334155; background: #f3f4f6; border: 1px solid #e5e7eb; padding: 2px 7px; border-radius: 5px; font-size: 12px; }
</style>
