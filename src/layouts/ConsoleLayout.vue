<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { NButton, NIcon, NSwitch, useMessage } from 'naive-ui'
import { ChevronRight, Copy, Logout, Menu2, Refresh, User, X } from '@vicons/tabler'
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
const ChannelGuideView = defineAsyncComponent(() => import('@/views/docs/ChannelGuideView.vue'))
const ModelTestsView = defineAsyncComponent(() => import('@/views/models/ModelTestsView.vue'))
const PlaygroundView = defineAsyncComponent(() => import('@/views/playground/PlaygroundView.vue'))
const SettingsView = defineAsyncComponent(() => import('@/views/settings/SettingsView.vue'))
const emit = defineEmits<{ logout: [] }>(), message = useMessage()
const { active, guideType, navigate, tabs } = useConsoleRouter()
const { data, loading, pending, autoRefresh, page, range, providerFilter, keyFilter, statusFilter, customRange, sourceFilter, requestIdFilter, modelFilter, errorFilter, minDuration, maxDuration, loadData, loadView, invalidate } = provideConsoleStore(active)
const providerShow = ref(false), selectedProvider = ref<Provider | null>(null), keyShow = ref(false), selectedKey = ref<ApiKey | null>(null)
const detailShow = ref(false), selectedRecord = ref<UsageRecord | null>(null)
const connected = ref<boolean | null>(null), updatedAt = ref<number | null>(null), refreshing = ref(false)
const baseUrl = window.location.origin + '/v1'
let timer: ReturnType<typeof setInterval> | undefined, filterTimer: ReturnType<typeof setTimeout> | undefined, refreshRunning = false
let queuedRefresh: { feedback: boolean } | undefined, disposed = false

const mainContent = ref<HTMLElement | null>(null)
const mobileNav = ref(false), menuButton = ref<HTMLButtonElement | null>(null), closeButton = ref<HTMLButtonElement | null>(null)
const mobileLayout = window.matchMedia('(max-width: 640px)')
async function openNavigation() {
  mobileNav.value = true
  await nextTick()
  closeButton.value?.focus()
}
async function closeNavigation() {
  if (!mobileNav.value) return
  mobileNav.value = false
  await nextTick()
  if (mobileLayout.matches) menuButton.value?.focus()
}
function closeOnDesktop(event: MediaQueryListEvent) { if (!event.matches) void closeNavigation() }
function trapNavigationFocus(event: KeyboardEvent) {
  if (!mobileNav.value) return
  const controls = (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('a[href], button:not([disabled])')
  const first = controls[0], last = controls[controls.length - 1]
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
  if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
}
watch([active, guideType], () => { void closeNavigation(); window.scrollTo(0, 0) })
onMounted(() => mobileLayout.addEventListener('change', closeOnDesktop))
onUnmounted(() => mobileLayout.removeEventListener('change', closeOnDesktop))

const activeTab = computed(() => tabs.find(t => t.id === active.value))
const groupLabels: Record<string, string> = {
  gateway: '接入配置',
  observe: '运行观测',
  tools: '诊断工具',
  system: '系统管理',
}
const navGroups = computed(() => [
  { id: 'gateway', label: groupLabels.gateway, items: tabs.filter(t => t.group === 'gateway') },
  { id: 'observe', label: groupLabels.observe, items: tabs.filter(t => t.group === 'observe') },
  { id: 'tools', label: groupLabels.tools, items: tabs.filter(t => t.group === 'tools') },
  { id: 'system', label: groupLabels.system, items: tabs.filter(t => t.group === 'system') },
])

async function refresh(silent = false, feedback = false) {
  if (disposed) return
  if (refreshRunning) {
    if (!silent) queuedRefresh = { feedback: feedback || Boolean(queuedRefresh?.feedback) }
    return
  }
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
    const next = queuedRefresh
    queuedRefresh = undefined
    if (next && !disposed) void refresh(false, next.feedback)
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
onUnmounted(() => { disposed = true; if (timer) clearInterval(timer); if (filterTimer) clearTimeout(filterTimer); invalidate() })
</script>

<template>
  <div class="console-shell">
    <a class="skip-link" href="#console-main" @click.prevent="mainContent?.focus()">跳转到主内容</a>
    <button v-if="mobileNav" class="navigation-scrim" tabindex="-1" aria-label="关闭导航" @click="closeNavigation" />
    <aside id="console-navigation" class="sidebar" :class="{ 'sidebar-open': mobileNav }" @keydown.esc.stop="closeNavigation" @keydown.tab="trapNavigationFocus">
      <div class="sidebar-head">
        <a class="brand" href="#providers" aria-label="模型驿站首页" @click="closeNavigation">
          <img class="brand-mark" :src="brandMark" alt="" width="32" height="32" />
          <span class="brand-text">模型驿站</span>
        </a>
        <button ref="closeButton" class="rail-close" type="button" aria-label="关闭菜单" @click="closeNavigation"><n-icon :component="X" :size="20" /></button>
      </div>
      <nav class="sidebar-nav" aria-label="管理导航">
        <div v-for="group in navGroups" :key="group.id" class="nav-group" role="group" :aria-label="group.label">
          <span class="nav-group-title" aria-hidden="true">{{ group.label }}</span>
          <a v-for="tab in group.items" :key="tab.id" :href="`#${tab.id}`"
            :class="['nav-item', { active: active === tab.id }]"
            :aria-current="active === tab.id ? 'page' : undefined" :aria-label="tab.label" :title="tab.label"
            @click.prevent="navigate(tab.id); closeNavigation()">
            <n-icon :component="tab.icon" :size="18" /><span>{{ tab.label }}</span>
          </a>
        </div>
      </nav>
      <div class="sidebar-bottom">
        <div class="sidebar-user" title="管理员"><span class="user-avatar" aria-hidden="true"><n-icon :component="User" :size="17" /></span><strong class="user-meta">管理员</strong></div>
        <button type="button" class="logout-btn" title="退出登录" aria-label="退出登录" @click="logout"><n-icon :component="Logout" :size="18" /></button>
      </div>
    </aside>

    <div class="workspace" :inert="mobileNav || undefined">
      <header class="connection-bar">
        <div class="bar-left">
          <button ref="menuButton" class="mobile-menu" type="button" aria-label="打开导航" aria-controls="console-navigation" :aria-expanded="mobileNav" @click="openNavigation"><n-icon :component="Menu2" :size="21" /></button>
          <nav class="topbar-breadcrumb" aria-label="当前位置">
            <span class="breadcrumb-root">{{ activeTab ? groupLabels[activeTab.group] : '' }}</span><n-icon class="breadcrumb-sep" :component="ChevronRight" :size="14" aria-hidden="true" />
            <h1 class="current-route-label">{{ active === 'providers' ? '渠道管理' : activeTab?.label }}</h1>
          </nav>
        </div>
        <div class="connection-actions" role="group" aria-label="网关与刷新">
          <button class="base-url" type="button" aria-label="复制 Base URL" :title="`复制网关入口：${baseUrl}`" @click="copyText(baseUrl)"><code>{{ baseUrl }}</code><n-icon :component="Copy" :size="16" /></button>
          <span class="service-status" role="status" :class="{ offline: connected === false, unknown: connected === null }" :title="updatedAt ? `最近刷新 ${new Date(updatedAt).toLocaleTimeString('zh-CN', { hour12: false })}` : undefined">
            <i aria-hidden="true" /><span>{{ connected === null ? '连接中' : connected ? '已连接' : '连接中断' }}</span>
          </span>
          <div class="refresh-controls">
            <label class="refresh-toggle" title="自动刷新"><span>自动刷新</span><n-switch v-model:value="autoRefresh" size="small" aria-label="自动刷新" /></label>
            <n-button quaternary size="small" class="refresh-button" :loading="refreshing" aria-label="刷新" title="刷新" @click="refresh(false, true)"><template #icon><n-icon :component="Refresh" :size="18" /></template></n-button>
          </div>
        </div>
      </header>

      <main id="console-main" ref="mainContent" class="workspace-body" tabindex="-1">
        <div class="workspace-stage">
          <ProvidersView v-if="active === 'providers'" @edit="editProvider" @navigate="navigate" />
          <KeysView v-else-if="active === 'keys'" @edit="editKey" />
          <ChannelGuideView v-else-if="active === 'channel-guide'" :provider-type="guideType" :types="data.types" @navigate="navigate" />
          <UsageView v-else-if="active === 'usage'" />
          <RequestsView v-else-if="active === 'requests'" @detail="openDetail" />
          <DocsView v-else-if="active === 'docs'" :providers="data.providers" @navigate="navigate" @create-key="editKey(null)" />
          <ModelTestsView v-else-if="active === 'probes'" :providers="data.providers" />
          <PlaygroundView v-else-if="active === 'playground'" :providers="data.providers" :keys="data.keys" />
          <SettingsView v-else-if="active === 'settings'" @restored="refresh()" />
        </div>
      </main>
    </div>

    <ProviderDrawer v-if="providerShow" v-model:show="providerShow" :provider="selectedProvider" :types="data.types" @saved="refresh()" />
    <KeyModal v-if="keyShow" v-model:show="keyShow" :item="selectedKey" :providers="data.providers" @saved="refresh()" />
    <RequestDetail v-if="detailShow" v-model:show="detailShow" :record="selectedRecord" />
  </div>
</template>
