<script setup lang="ts">
import { computed, h, ref } from 'vue'
import { NButton, NIcon, NInput, NSelect, NDataTable, NSwitch, NTag, NEmpty, type DataTableColumns } from 'naive-ui'
import { Plus, Settings, Search, ArrowUpRight, Copy } from '@vicons/tabler'
import { updateProvider, deleteProvider, resetProvider } from '@/api/providers'
import { date, number } from '@/utils/format'
import { useConsoleStore } from '@/store/console'
import { preference } from '@/store/preferences'
import { useTableActions } from '@/composables/useTableActions'
import type { Provider } from '@/types'

const emit = defineEmits<{ edit: [Provider | null]; navigate: [string] }>()
const { data, loading, pending } = useConsoleStore()
const { run, copyText, actionButton, deleteButton } = useTableActions()
const search = ref(''), channelState = preference('channelState', 'all'), channelType = preference<string | null>('channelType', null)
const stateOptions = [{ label: '全部', value: 'all' }, { label: '启用', value: 'enabled' }, { label: '停用', value: 'disabled' }]
const editProvider = (provider: Provider | null) => emit('edit', provider)
const navigate = (page: string) => emit('navigate', page)
const unifiedBaseUrl = window.location.origin + '/v1'

const enabledCount = computed(() => data.value.providers.filter(p => p.enabled).length)
const totalModels = computed(() => data.value.providers.reduce((sum, p) => sum + p.models.length, 0))
const coolingCount = computed(() => data.value.providers.filter(p => p.health?.openUntil && p.health.openUntil > Date.now()).length)

const filteredProviders = computed(() => data.value.providers.filter(p => (
  (!search.value || (p.name + ' ' + p.slug).toLowerCase().includes(search.value.toLowerCase())) &&
  (!channelType.value || p.type === channelType.value) &&
  (channelState.value === 'all' || (channelState.value === 'enabled' ? p.enabled : !p.enabled))
)))

const providerColumns = computed<DataTableColumns<Provider>>(() => [
  { title: '名称', key: 'name', width: 170, ellipsis: { tooltip: true }, render: p => h('span', { class: 'provider-name' }, p.name) },
  { title: '类型', key: 'type', width: 120, render: p => h(NTag, { size: 'small', bordered: false, type: p.type === 'workbuddy' ? 'info' : 'success' }, { default: () => p.type === 'workbuddy' ? 'WorkBuddy' : 'OpenRouter' }) },
  { title: '状态', key: 'enabled', width: 76, render: p => h(NSwitch, { size: 'small', value: p.enabled, loading: pending.value.has(p.id), disabled: pending.value.has(p.id), 'aria-label': `启用 ${p.name}`, onUpdateValue: enabled => run(p.id, () => updateProvider(p.id, { enabled })) }) },
  { title: '代理入口', key: 'endpoint', minWidth: 210, render: p => h('button', { class: 'endpoint', onClick: () => copyText(window.location.origin + '/p/' + (p.slug || p.id) + '/v1'), title: '复制调用地址' }, '/p/' + (p.slug || p.id) + '/v1') },
  { title: '模型数', key: 'models', width: 84, render: p => number(p.models.length) },
  { title: '优先级', key: 'priority', width: 80 },
  { title: '健康状态', key: 'health', width: 110, render: p => p.health?.openUntil && p.health.openUntil > Date.now() ? h(NButton, { size: 'tiny', quaternary: true, type: 'warning', onClick: () => run(p.id, () => resetProvider(p.id), '冷却已解除') }, { default: () => '冷却中 · 重置' }) : p.health?.failures ? h(NTag, { size: 'small', bordered: false, type: 'warning' }, { default: () => '失败 ' + p.health?.failures }) : h(NTag, { size: 'small', bordered: false, type: 'success' }, { default: () => '正常' }) },
  { title: '凭据到期', key: 'expiresAt', width: 165, render: p => date(p.expiresAt) },
  { title: '操作', key: 'actions', width: 124, fixed: 'right', align: 'right', render: p => h('div', { class: 'cell-actions' }, [actionButton('编辑', Settings, () => editProvider(p), pending.value.has(p.id)), deleteButton(p.id, () => deleteProvider(p.id), p.enabled || pending.value.has(p.id))]) },
])
</script>

<template>
  <div class="gateway-overview">
    <div class="gateway-stat-card">
      <span>已启用渠道</span>
      <strong>{{ enabledCount }}<small>/{{ data.providers.length }}</small></strong>
    </div>
    <div class="gateway-stat-card">
      <span>聚合模型总数</span>
      <strong>{{ number(totalModels) }}</strong>
    </div>
    <div class="gateway-stat-card">
      <span>熔断冷却中</span>
      <strong :class="{ 'is-warn': coolingCount > 0 }">{{ coolingCount }}</strong>
    </div>
    <div class="gateway-stat-card gateway-entry-card">
      <span>统一路由前缀</span>
      <button class="gateway-entry-copy" title="复制统一 Base URL" @click="copyText(unifiedBaseUrl)">
        <code>/v1</code>
        <n-icon :component="Copy" :size="14" />
      </button>
    </div>
  </div>

  <div class="content-toolbar provider-toolbar">
    <div class="provider-filters">
      <n-input v-model:value="search" clearable placeholder="搜索渠道" :input-props="{ autocomplete: 'off', 'aria-label': '搜索渠道' }">
        <template #prefix><n-icon :component="Search" /></template>
      </n-input>
      <n-select v-model:value="channelType" clearable :options="data.types.map(t => ({ label: t.label, value: t.type }))" placeholder="全部类型" aria-label="筛选渠道类型" />
      <n-select v-model:value="channelState" :options="stateOptions" aria-label="筛选渠道状态" />
    </div>
    <n-button type="primary" :disabled="!data.types.length" @click="editProvider(null)">
      <template #icon><n-icon :component="Plus" /></template>添加渠道
    </n-button>
  </div>

  <div class="table-surface">
    <n-data-table
      :columns="providerColumns"
      :data="filteredProviders"
      :loading="loading"
      :bordered="false"
      :scroll-x="1160"
      size="small"
      :row-key="(p: Provider) => p.id"
      :pagination="filteredProviders.length > 12 ? { pageSize: 12 } : false"
    >
      <template #empty>
        <n-empty description="暂无渠道">
          <template #extra>
            <n-button size="small" :disabled="!data.types.length" @click="data.providers.length ? (search = '', channelState = 'all', channelType = null) : editProvider(null)">
              {{ data.providers.length ? '清除筛选' : '添加渠道' }}
            </n-button>
          </template>
        </n-empty>
      </template>
    </n-data-table>
    <div class="table-footnote">
      <span>{{ filteredProviders.length }} 个渠道</span>
      <span><i class="status-dot" />{{ enabledCount }} 个已启用</span>
      <button @click="navigate('docs')">查看接入方式<n-icon :component="ArrowUpRight" /></button>
    </div>
  </div>
</template>

<style scoped>
.gateway-overview {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}
.gateway-stat-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 9px;
  padding: 12px 15px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.gateway-stat-card > span { font-size: 11px; color: var(--muted); }
.gateway-stat-card > strong { font-size: 20px; font-weight: 650; color: #0f172a; line-height: 1.25; font-variant-numeric: tabular-nums; }
.gateway-stat-card > strong small { font-size: 13px; font-weight: 500; color: var(--muted); margin-left: 2px; }
.gateway-stat-card > strong.is-warn { color: #b45309; }
.gateway-entry-copy {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: #f8fafc;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 8px;
  color: #0f766e;
  font-size: 12px;
  max-width: 100%;
}
.gateway-entry-copy:hover { background: #ecfdf5; border-color: var(--accent-border); }

.provider-filters { display: grid; grid-template-columns: minmax(160px, 240px) 140px 112px; gap: 8px; min-width: 0; }

@media (max-width: 900px) {
  .gateway-overview { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 800px) {
  .provider-toolbar { flex-wrap: wrap; }
  .provider-filters { flex: 1; grid-template-columns: minmax(140px, 1fr) 120px 100px; }
}
@media (max-width: 650px) {
  .gateway-overview { gap: 8px; }
  .gateway-stat-card { padding: 10px 12px; }
  .gateway-stat-card > strong { font-size: 18px; }
  .provider-filters { flex-basis: 100%; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .provider-filters > :deep(.n-input) { grid-column: 1 / -1; }
  .provider-toolbar > :deep(.n-button) { margin-left: auto; }
}
</style>
