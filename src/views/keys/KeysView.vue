<script setup lang="ts">
import { computed, h, ref } from 'vue'
import { NButton, NIcon, NInput, NSelect, NDataTable, NSwitch, NEmpty, type DataTableColumns } from 'naive-ui'
import { Plus, Settings, Search } from '@vicons/tabler'
import { updateKey, deleteKey } from '@/api/keys'
import { date, number, money } from '@/utils/format'
import { useConsoleStore } from '@/store/console'
import { preference } from '@/store/preferences'
import { useTableActions } from '@/composables/useTableActions'
import type { ApiKey } from '@/types'

const emit = defineEmits<{ edit: [ApiKey | null] }>()
const { data, loading, pending } = useConsoleStore()
const { run, actionButton, deleteButton } = useTableActions()
const search = ref(''), keyState = preference<string | null>('keyState', null)
const editKey = (key: ApiKey | null) => emit('edit', key)

const activeKeysCount = computed(() => data.value.keys.filter(k => k.enabled && (!k.expiresAt || k.expiresAt > Date.now())).length)
const todayRequests = computed(() => data.value.keys.reduce((sum, k) => sum + (k.usage?.daily.requests || 0), 0))
const todayCost = computed(() => data.value.keys.reduce((sum, k) => sum + (k.usage?.daily.cost || 0), 0))
const activeInflight = computed(() => data.value.keys.reduce((sum, k) => sum + (k.active || 0), 0))

const filteredKeys = computed(() => data.value.keys.filter(k => (
  (!search.value || (k.name + ' ' + k.prefix).toLowerCase().includes(search.value.toLowerCase())) &&
  (!keyState.value || (keyState.value === 'expired' ? Boolean(k.expiresAt && k.expiresAt <= Date.now()) : keyState.value === 'enabled' ? k.enabled && (!k.expiresAt || k.expiresAt > Date.now()) : !k.enabled))
)))

const keyColumns = computed<DataTableColumns<ApiKey>>(() => [
  { title: '名称', key: 'name', width: 140, ellipsis: { tooltip: true } },
  { title: '密钥', key: 'prefix', width: 200, render: k => h('code', { class: 'key-prefix-code' }, k.prefix) },
  { title: '启用', key: 'enabled', width: 76, render: k => h(NSwitch, { size: 'small', value: k.enabled, loading: pending.value.has(k.id), 'aria-label': `启用 ${k.name}`, onUpdateValue: enabled => run(k.id, () => updateKey(k.id, { enabled })) }) },
  { title: '可用渠道', key: 'providerIds', minWidth: 160, ellipsis: { tooltip: true }, render: k => k.providerIds.map(id => data.value.providers.find(p => p.id === id)?.name || '已删除').join('、') || '—' },
  { title: '已用请求', key: 'used', width: 100, render: k => number(k.used) },
  { title: '请求上限', key: 'requestLimit', width: 100, render: k => k.requestLimit ? number(k.requestLimit) : '不限' },
  { title: '每分钟上限', key: 'rpm', width: 110, render: k => k.rpm ? number(k.rpm) : '不限' },
  { title: '今日请求', key: 'dailyUsed', width: 100, render: k => number(k.usage?.daily.requests) },
  { title: '今日费用', key: 'dailyCost', width: 115, render: k => k.usage?.daily.unknownCost ? '未知' : money(k.usage?.daily.cost) },
  { title: '进行中', key: 'active', width: 84, render: k => number(k.active) },
  { title: '到期时间', key: 'expiresAt', width: 165, render: k => date(k.expiresAt) },
  { title: '操作', key: 'actions', width: 124, fixed: 'right', align: 'right', render: k => h('div', { class: 'cell-actions' }, [actionButton('编辑', Settings, () => editKey(k), pending.value.has(k.id)), deleteButton(k.id, () => deleteKey(k.id), pending.value.has(k.id))]) },
])
</script>

<template>
  <div class="keys-overview">
    <div class="key-stat-card"><span>有效密钥</span><strong>{{ activeKeysCount }}<small>/{{ data.keys.length }}</small></strong></div>
    <div class="key-stat-card"><span>今日请求</span><strong>{{ number(todayRequests) }}</strong></div>
    <div class="key-stat-card"><span>今日费用</span><strong>{{ money(todayCost) }}</strong></div>
    <div class="key-stat-card"><span>进行中并发</span><strong>{{ number(activeInflight) }}</strong></div>
  </div>

  <div class="content-toolbar">
    <div class="toolbar-controls">
      <n-input v-model:value="search" clearable placeholder="搜索名称或密钥" class="search-input" :input-props="{ autocomplete: 'off', 'aria-label': '搜索密钥' }">
        <template #prefix><n-icon :component="Search" /></template>
      </n-input>
      <n-select v-model:value="keyState" clearable :options="[{ label: '启用', value: 'enabled' }, { label: '停用', value: 'disabled' }, { label: '已过期', value: 'expired' }]" placeholder="全部状态" class="compact-select" aria-label="筛选密钥状态" />
    </div>
    <n-button type="primary" :disabled="!data.providers.length" @click="editKey(null)">
      <template #icon><n-icon :component="Plus" /></template>生成 API Key
    </n-button>
  </div>

  <div class="table-surface">
    <n-data-table
      :columns="keyColumns"
      :data="filteredKeys"
      :loading="loading"
      :bordered="false"
      :scroll-x="1480"
      size="small"
      :row-key="(k: ApiKey) => k.id"
      :pagination="filteredKeys.length > 12 ? { pageSize: 12 } : false"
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
    <div class="table-footnote">
      <span>{{ filteredKeys.length }} 个密钥</span>
      <span>密钥仅在生成时显示一次</span>
    </div>
  </div>
</template>

<style scoped>
.keys-overview {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}
.key-stat-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 9px;
  padding: 12px 15px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.key-stat-card > span { font-size: 11px; color: var(--muted); }
.key-stat-card > strong { font-size: 20px; font-weight: 650; color: #0f172a; line-height: 1.25; font-variant-numeric: tabular-nums; }
.key-stat-card > strong small { font-size: 13px; font-weight: 500; color: var(--muted); margin-left: 2px; }
:deep(.key-prefix-code) { color: #334155; background: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-size: 11px; }

@media (max-width: 900px) {
  .keys-overview { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 650px) {
  .keys-overview { gap: 8px; }
  .key-stat-card { padding: 10px 12px; }
  .key-stat-card > strong { font-size: 18px; }
}
</style>
