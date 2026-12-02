<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { NButton, NIcon, NSwitch, useMessage } from 'naive-ui'
import { Copy, Logout, Refresh } from '@vicons/tabler'
import { signOut } from '@/api/auth'
import { copy } from '@/utils/clipboard'
import { useConsoleRouter } from '@/router'
import { provideConsoleStore } from '@/store/console'
import brandMark from '@/assets/icons/model-station.svg'
import type { ApiKey, Provider, UsageRecord } from '@/types'

const ProviderDrawer = defineAsyncComponent(() => import('@/components/providers/ProviderDrawer.vue'))
const KeyModal = defineAsyncComponent(() => import('@/components/keys/KeyModal.vue'))
const RequestDetail = defineAsyncComponent(() => import('@/components/requests/RequestDetail.vue'))
const ProvidersView = defineAsyncComponent(() => import('@/views/providers/ProvidersView.vue'))
const KeysView = defineAsyncComponent(() => import('@/views/keys/KeysView.vue'))
const UsageView = defineAsyncComponent(() => import('@/views/usage/UsageView.vue'))
const RequestsView = defineAsyncComponent(() => import('@/views/requests/RequestsView.vue'))
const DocsView = defineAsyncComponent(() => import('@/views/docs/DocsView.vue'))
const ModelTestsView = defineAsyncComponent(() => import('@/views/models/ModelTestsView.vue'))
const PlaygroundView = defineAsyncComponent(() => import('@/views/playground/PlaygroundView.vue'))
const SettingsView = defineAsyncComponent(() => import('@/views/settings/SettingsView.vue'))
const emit = defineEmits<{ logout: [] }>(), message = useMessage()
const { active, navigate, tabs } = useConsoleRouter()
const { data, loading, pending, autoRefresh, page, range, providerFilter, keyFilter, statusFilter, customRange, sourceFilter, requestIdFilter, modelFilter, errorFilter, minDuration, maxDuration, loadData, loadView, invalidate } = provideConsoleStore(active)
const providerShow = ref(false), selectedProvider = ref<Provider | null>(null), keyShow = ref(false), selectedKey = ref<ApiKey | null>(null)
const detailShow = ref(false), selectedRecord = ref<UsageRecord | null>(null)
const connected = ref<boolean | null>(null), updatedAt = ref<number | null>(null), refreshing = ref(false)
const baseUrl = window.location.origin + '/v1'
let timer: ReturnType<typeof setInterval> | undefined, filterTimer: ReturnType<typeof setTimeout> | undefined, refreshRunning = false

const enabledProviders = computed(() => data.value.providers.filter(p => p.enabled).length)
const enabledKeys = computed(() => data.value.keys.filter(k => k.enabled && (!k.expiresAt || k.expiresAt > Date.now())).length)
const totalModels = computed(() => data.value.providers.reduce((sum, p) => sum + (p.enabled ? p.models.length : 0), 0))
const activeTab = computed(() => tabs.find(t => t.id === active.value))
const navGroups = computed(() => [
  { id: 'gateway', items: tabs.filter(t => t.group === 'gateway') },
  { id: 'observe', items: tabs.filter(t => t.group === 'observe') },
  { id: 'tools', items: tabs.filter(t => t.group === 'tools') },
  { id: 'system', items: tabs.filter(t => t.group === 'system') },
])

async function refresh(silent = false, feedback = false) {
  if (refreshRunning) return
  refreshRunning = true
  if (!silent) { refreshing.value = true; loading.value = true }
  try {
    await Promise.all([loadData(), loadView()])
    if (!silent && feedback) message.success('已刷新')
    connected.value = true
    updatedAt.value = Date.now()
  } catch (e) {
    // 自动刷新失败保留当前内容，只更新连接状态，不弹窗或显示错误横幅。
    if (!silent) message.error((e as Error).message)
    connected.value = false
  } finally {
    refreshRunning = false
    if (!silent) { loading.value = false; refreshing.value = false }
  }
}

function editProvider(p: Provider | null) { selectedProvider.value = p; providerShow.value = true }
function editKey(k: ApiKey | null) { selectedKey.value = k; keyShow.value = true }
function openDetail(r: UsageRecord) { selectedRecord.value = r; detailShow.value = true }

async function copyText(value: string) {
  try { await copy(value); message.success('已复制') } catch (e) { message.error((e as Error).message) }
}

async function logout() {
  try { await signOut(); message.success('已退出登录'); emit('logout') } catch (e) { message.error((e as Error).message) }
}
watch([active, range, providerFilter, keyFilter, statusFilter, customRange, sourceFilter], () => { page.value = 1; loadView().catch(e => message.error(e.message)) })
watch([modelFilter, errorFilter, minDuration, maxDuration, requestIdFilter], () => { if (filterTimer) clearTimeout(filterTimer); filterTimer = setTimeout(() => { page.value = 1; loadView().catch(e => message.error(e.message)) }, 350) })
watch(page, () => { if (active.value === 'requests') loadView().catch(e => message.error(e.message)) })
onMounted(() => {
  refresh()
  timer = setInterval(() => {
    const interacting = document.activeElement?.matches('input, textarea, [contenteditable="true"]') || document.querySelector('.n-popover, .n-popconfirm, .n-drawer')
    if (autoRefresh.value && ['providers', 'keys', 'usage', 'requests'].includes(active.value) && !document.hidden && !providerShow.value && !keyShow.value && !detailShow.value && !pending.value.size && !interacting) refresh(true)
  }, 15000)
})
onUnmounted(() => { if (timer) clearInterval(timer); if (filterTimer) clearTimeout(filterTimer); invalidate() })
</script>

<template>
  <div class="console-shell">
    <aside class="sidebar">
      <div class="sidebar-head">
        <a class="brand" href="#providers" aria-label="模型驿站首页">
          <img class="brand-mark" :src="brandMark" alt="" width="28" height="28" />
          <div class="brand-text">
            <span>模型驿站</span>
            <small>API 反向代理</small>
          </div>
        </a>
        <div class="service-status" :class="{ offline: connected === false, unknown: connected === null }">
          <i :class="{ offline: connected === false, unknown: connected === null }" />
          <span>{{ connected === null ? '连接中' : connected ? '已连接' : '连接中断' }}</span>
        </div>
      </div>

      <nav class="sidebar-nav" aria-label="管理导航">
        <div v-for="group in navGroups" :key="group.id" class="nav-group">
          <button
            v-for="tab in group.items"
            :key="tab.id"
            :class="['nav-item', { active: active === tab.id, 'nav-docs': tab.id === 'docs' }]"
            :aria-current="active === tab.id ? 'page' : undefined"
            :aria-label="tab.label"
            :title="tab.label"
            @click="navigate(tab.id)"
          >
            <n-icon :component="tab.icon" :size="18" />
            <span>{{ tab.label }}</span>
            <span v-if="tab.id === 'providers'" class="nav-count">{{ enabledProviders }}/{{ data.providers.length }}</span>
            <span v-else-if="tab.id === 'keys'" class="nav-count">{{ enabledKeys }}/{{ data.keys.length }}</span>
          </button>
        </div>
      </nav>

      <div class="sidebar-bottom">
        <div class="sidebar-gateway-mini" title="当前可用模型">
          <span>可用模型</span>
          <b>{{ totalModels }}</b>
        </div>
        <n-button quaternary block class="logout-btn" aria-label="退出登录" @click="logout">
          <template #icon><n-icon :component="Logout" /></template>
          <span>退出登录</span>
        </n-button>
      </div>
    </aside>

    <div class="workspace">
      <header class="connection-bar">
        <div class="bar-left">
          <span class="current-route-label">{{ activeTab?.label }}</span>
          <div class="connection-address">
            <span class="connection-label">网关入口</span>
            <button class="base-url" :title="baseUrl" @click="copyText(baseUrl)">{{ baseUrl }}</button>
            <n-button quaternary size="tiny" class="copy-base-btn" aria-label="复制 Base URL" @click="copyText(baseUrl)">
              <template #icon><n-icon :component="Copy" :size="14" /></template>
            </n-button>
          </div>
        </div>

        <div class="connection-actions">
          <div class="gateway-pills">
            <span class="gw-pill">渠道 <b>{{ enabledProviders }}/{{ data.providers.length }}</b></span>
            <span class="gw-pill">密钥 <b>{{ enabledKeys }}</b></span>
          </div>
          <span v-if="updatedAt" class="updated-at">{{ new Date(updatedAt).toLocaleTimeString('zh-CN', { hour12: false }) }}</span>
          <label class="refresh-toggle">
            <n-switch v-model:value="autoRefresh" size="small" aria-label="自动刷新" />
            <span>自动刷新</span>
          </label>
          <n-button quaternary size="small" :loading="refreshing" aria-label="刷新" @click="refresh(false, true)">
            <template #icon><n-icon :component="Refresh" /></template>
          </n-button>
        </div>
      </header>

      <main class="workspace-body">
        <ProvidersView v-if="active === 'providers'" @edit="editProvider" @navigate="navigate" />
        <KeysView v-else-if="active === 'keys'" @edit="editKey" />
        <UsageView v-else-if="active === 'usage'" />
        <RequestsView v-else-if="active === 'requests'" @detail="openDetail" />
        <DocsView v-else-if="active === 'docs'" :providers="data.providers" @navigate="navigate" @create-key="editKey(null)" />
        <ModelTestsView v-else-if="active === 'probes'" :providers="data.providers" />
        <PlaygroundView v-else-if="active === 'playground'" :providers="data.providers" :keys="data.keys" />
        <SettingsView v-else-if="active === 'settings'" @restored="refresh()" />
      </main>
    </div>

    <ProviderDrawer v-if="providerShow" v-model:show="providerShow" :provider="selectedProvider" :types="data.types" @saved="refresh()" />
    <KeyModal v-if="keyShow" v-model:show="keyShow" :item="selectedKey" :providers="data.providers" @saved="refresh()" />
    <RequestDetail v-if="detailShow" v-model:show="detailShow" :record="selectedRecord" />
  </div>
</template>
