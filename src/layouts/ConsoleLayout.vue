<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { NButton, NIcon, NSwitch, useMessage } from 'naive-ui'
import { Check, Command, Copy, Logout, Menu2, Refresh, Search, User, X } from '@vicons/tabler'
import { signOut } from '@/api/auth'
import { copy } from '@/utils/clipboard'
import { nextCloudflareQuotaTarget, type QuotaAttempt } from '@/utils/provider-quota'
import { useConsoleRouter } from '@/router'
import { provideConsoleStore } from '@/store/console'
import brandMark from '@/assets/icons/model-station.svg'
import type { ApiKey, Provider } from '@/types'

const ProviderDrawer = defineAsyncComponent(() => import('@/components/providers/ProviderDrawer.vue'))
const KeyModal = defineAsyncComponent(() => import('@/components/keys/KeyModal.vue'))
const CommandPalette = defineAsyncComponent(() => import('@/components/ui/CommandPalette.vue'))
const ProvidersView = defineAsyncComponent(() => import('@/views/providers/ProvidersView.vue'))
const KeysView = defineAsyncComponent(() => import('@/views/keys/KeysView.vue'))
const UsageView = defineAsyncComponent(() => import('@/views/usage/UsageView.vue'))
const RequestsView = defineAsyncComponent(() => import('@/views/requests/RequestsView.vue'))
const DocsView = defineAsyncComponent(() => import('@/views/docs/DocsView.vue'))
const ChannelGuideView = defineAsyncComponent(() => import('@/views/docs/ChannelGuideView.vue'))
const ModelTestsView = defineAsyncComponent(() => import('@/views/models/ModelTestsView.vue'))
const PlaygroundView = defineAsyncComponent(() => import('@/views/playground/PlaygroundView.vue'))
const SettingsView = defineAsyncComponent(() => import('@/views/settings/SettingsView.vue'))

const emit = defineEmits<{ logout: [] }>()
const message = useMessage()
const { active, guideType, navigate, tabs } = useConsoleRouter()
const {
  data, now, loading, pending, autoRefresh, page, range,
  providerFilter, keyFilter, statusFilter, customRange, sourceFilter,
  requestIdFilter, modelFilter, errorFilter, minDuration, maxDuration,
  inspectQuota, loadData, loadView, invalidate,
} = provideConsoleStore(active)

const providerShow = ref(false)
const selectedProvider = ref<Provider | null>(null)
const keyShow = ref(false)
const selectedKey = ref<ApiKey | null>(null)
const paletteShow = ref(false)
const connected = ref<boolean | null>(null)
const updatedAt = ref<number | null>(null)
const refreshing = ref(false)
const baseCopied = ref(false)
const baseUrl = window.location.origin + '/v1'
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

let timer: ReturnType<typeof setInterval> | undefined
let filterTimer: ReturnType<typeof setTimeout> | undefined
let copyTimer: ReturnType<typeof setTimeout> | undefined
let refreshRunning = false
let queuedRefresh: { feedback: boolean } | undefined
let disposed = false
let quotaSyncRunning = false
const quotaAttempts = new Map<string, QuotaAttempt>()

const mainContent = ref<HTMLElement | null>(null)
const mobileNav = ref(false)
const menuButton = ref<HTMLButtonElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const mobileLayout = window.matchMedia('(max-width: 860px)')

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
function closeOnDesktop(event: MediaQueryListEvent) {
  if (!event.matches) void closeNavigation()
}
function trapNavigationFocus(event: KeyboardEvent) {
  if (!mobileNav.value) return
  const controls = (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('a[href], button:not([disabled])')
  const first = controls[0], last = controls[controls.length - 1]
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
  if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
}
function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    paletteShow.value = !paletteShow.value
  }
}

watch([active, guideType], () => { void closeNavigation(); window.scrollTo(0, 0) })

const enabledChannelCount = computed(() => data.value.providers.filter(p => p.enabled).length)
const activeModelCount = computed(() => new Set(data.value.providers.filter(p => p.enabled).flatMap(p => p.models.map(m => m.id))).size)
const coolingChannelCount = computed(() => data.value.providers.filter(p => Boolean(p.health?.openUntil && p.health.openUntil > now.value)).length)
const activeKeyCount = computed(() => data.value.keys.filter(k => k.enabled && (!k.expiresAt || k.expiresAt > now.value)).length)
const syncedTimeText = computed(() => updatedAt.value ? new Date(updatedAt.value).toLocaleTimeString('zh-CN', { hour12: false }) : '')

const groupLabels: Record<string, string> = {
  gateway: '接入调度',
  observe: '运行观测',
  tools: '诊断实验',
  system: '文档系统',
}
const navGroups = computed(() => [
  { id: 'gateway', label: groupLabels.gateway, items: tabs.filter(t => t.group === 'gateway') },
  { id: 'observe', label: groupLabels.observe, items: tabs.filter(t => t.group === 'observe') },
  { id: 'tools', label: groupLabels.tools, items: tabs.filter(t => t.group === 'tools') },
  { id: 'system', label: groupLabels.system, items: tabs.filter(t => t.group === 'system') },
])

function canAutoRefresh() {
  if (disposed || !autoRefresh.value || document.hidden || mobileNav.value || providerShow.value || keyShow.value || paletteShow.value || pending.value.size) return false
  if (!['providers', 'keys', 'usage', 'requests'].includes(active.value)) return false
  return !document.activeElement?.matches('input, textarea, [contenteditable="true"]')
    && !document.querySelector('.n-popover, .n-popconfirm, .n-drawer, .n-modal, .inline-inspector')
}

async function syncCloudflareQuota() {
  if (quotaSyncRunning || !canAutoRefresh() || !data.value.types.some(t => t.type === 'cloudflare' && t.capabilities?.quota)) return
  const providers = data.value.providers
  for (const id of quotaAttempts.keys()) if (!providers.some(p => p.id === id)) quotaAttempts.delete(id)
  const at = Date.now()
  const target = nextCloudflareQuotaTarget(providers, quotaAttempts, at)
  if (!target) return
  quotaAttempts.set(target.id, { at, updatedAt: target.updatedAt })
  quotaSyncRunning = true
  try {
    await inspectQuota(target.id)
    if (canAutoRefresh() && !refreshRunning) await loadData()
  } catch {
    // An upstream quota failure must not mark the gateway offline or interrupt the operator.
    // The attempt timestamp also limits repeated requests on errors.
  } finally {
    quotaSyncRunning = false
  }
}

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
    void syncCloudflareQuota()
  } catch (e) {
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

async function copyText(value: string) {
  try {
    await copy(value)
    baseCopied.value = true
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { baseCopied.value = false }, 1600)
    message.success('已复制')
  } catch (e) {
    message.error((e as Error).message)
  }
}

async function logout() {
  try { await signOut(); message.success('已退出登录'); emit('logout') } catch (e) { message.error((e as Error).message) }
}

watch([active, range, providerFilter, keyFilter, statusFilter, customRange, sourceFilter], () => {
  page.value = 1
  loadView().catch(e => message.error(e.message))
})
watch([modelFilter, errorFilter, minDuration, maxDuration, requestIdFilter], () => {
  if (filterTimer) clearTimeout(filterTimer)
  filterTimer = setTimeout(() => { page.value = 1; loadView().catch(e => message.error(e.message)) }, 350)
})
watch(page, () => {
  if (active.value === 'requests') loadView().catch(e => message.error(e.message))
})

onMounted(() => {
  mobileLayout.addEventListener('change', closeOnDesktop)
  window.addEventListener('keydown', onGlobalKeydown)
  void refresh()
  timer = setInterval(() => {
    if (canAutoRefresh()) void refresh(true)
  }, 15000)
})

onUnmounted(() => {
  disposed = true
  mobileLayout.removeEventListener('change', closeOnDesktop)
  window.removeEventListener('keydown', onGlobalKeydown)
  if (timer) clearInterval(timer)
  if (filterTimer) clearTimeout(filterTimer)
  if (copyTimer) clearTimeout(copyTimer)
  quotaAttempts.clear()
  invalidate()
})
</script>

<template>
  <div class="console-shell">
    <a class="skip-link" href="#console-main" @click.prevent="mainContent?.focus()">跳转到主内容</a>

    <!-- 移动端抽屉导航 -->
    <button v-if="mobileNav" class="navigation-scrim" tabindex="-1" aria-label="关闭导航" @click="closeNavigation" />
    <aside
      id="console-navigation"
      class="mobile-drawer-nav"
      :class="{ 'sidebar-open': mobileNav }"
      aria-label="移动端管理导航"
      @keydown.esc.stop="closeNavigation"
      @keydown.tab="trapNavigationFocus"
    >
      <div class="mobile-drawer-head">
        <a class="brand" href="#providers" aria-label="模型驿站首页" @click="closeNavigation">
          <img class="brand-mark" :src="brandMark" alt="" width="28" height="28" />
          <span class="brand-text">模型驿站</span>
        </a>
        <button ref="closeButton" class="rail-close" type="button" aria-label="关闭菜单" @click="closeNavigation">
          <n-icon :component="X" :size="19" />
        </button>
      </div>
      <nav class="mobile-drawer-links" aria-label="移动导航菜单">
        <div v-for="group in navGroups" :key="group.id" class="mobile-nav-group" role="group" :aria-label="group.label">
          <span class="mobile-group-title" aria-hidden="true">{{ group.label }}</span>
          <a
            v-for="tab in group.items"
            :key="tab.id"
            :href="`#${tab.id}`"
            :class="['nav-item mobile-nav-item', { active: active === tab.id }]"
            :aria-current="active === tab.id ? 'page' : undefined"
            :aria-label="tab.label"
            @click.prevent="navigate(tab.id); closeNavigation()"
          >
            <n-icon :component="tab.icon" :size="17" />
            <span>{{ tab.label }}</span>
            <span v-if="tab.id === 'providers' && coolingChannelCount > 0" class="nav-alert-pill">{{ coolingChannelCount }}</span>
          </a>
        </div>
      </nav>
      <div class="mobile-drawer-foot">
        <div class="drawer-user">
          <span class="user-avatar" aria-hidden="true"><n-icon :component="User" :size="15" /></span>
          <strong class="user-meta">管理员</strong>
        </div>
        <button type="button" class="logout-btn" title="退出登录" aria-label="退出登录" @click="logout">
          <n-icon :component="Logout" :size="17" />
        </button>
      </div>
    </aside>

    <!-- 双层顶部指挥舱 + 全宽业务舞台 -->
    <div class="workspace" :inert="mobileNav || undefined">
      <header class="command-deck connection-bar">
        <!-- Tier 1: 全局墨石状态舱 -->
        <div class="masthead-tier">
          <div class="masthead-inner">
            <div class="masthead-left">
              <button
                ref="menuButton"
                class="mobile-menu"
                type="button"
                aria-label="打开导航"
                aria-controls="console-navigation"
                :aria-expanded="mobileNav"
                @click="openNavigation"
              >
                <n-icon :component="Menu2" :size="20" />
              </button>
              <a class="brand" href="#providers" aria-label="模型驿站首页" @click.prevent="navigate('providers')">
                <img class="brand-mark" :src="brandMark" alt="" width="26" height="26" />
                <span class="brand-text">模型驿站</span>
              </a>

              <div class="gateway-capsule" role="group" aria-label="网关状态与入口">
                <span
                  class="service-status"
                  role="status"
                  :class="{ offline: connected === false, unknown: connected === null, pulsing: connected === true && autoRefresh }"
                  :title="syncedTimeText ? `最近同步 ${syncedTimeText}` : undefined"
                >
                  <i aria-hidden="true" />
                  <span>{{ connected === null ? '连接中' : connected ? '已连接' : '连接中断' }}</span>
                </span>
                <span class="capsule-sep" aria-hidden="true" />
                <button
                  class="base-url"
                  :class="{ copied: baseCopied }"
                  type="button"
                  aria-label="复制 Base URL"
                  :title="`复制统一代理入口：${baseUrl}`"
                  @click="copyText(baseUrl)"
                >
                  <code>{{ baseUrl }}</code>
                  <n-icon :component="baseCopied ? Check : Copy" :size="13" />
                </button>
                <span class="capsule-telemetry" aria-hidden="true">
                  {{ enabledChannelCount }} 渠道 · {{ activeModelCount }} 模型
                </span>
              </div>
            </div>

            <div class="connection-actions" role="group" aria-label="全局控制">
              <button
                type="button"
                class="cmd-trigger"
                aria-label="打开快捷指令"
                title="打开全局指令面板"
                @click="paletteShow = true"
              >
                <n-icon :component="Search" :size="14" />
                <span class="cmd-trigger-text">快速跳转与指令</span>
                <kbd class="cmd-shortcut"><n-icon v-if="isMac" :component="Command" :size="11" /><span v-else>Ctrl</span>K</kbd>
              </button>

              <div class="refresh-controls">
                <span v-if="syncedTimeText" class="synced-clock" title="上次同步时间">{{ syncedTimeText }}</span>
                <label class="refresh-toggle" title="每 15 秒静默同步数据">
                  <span>自动刷新</span>
                  <n-switch v-model:value="autoRefresh" size="small" aria-label="自动刷新" />
                </label>
                <n-button
                  quaternary
                  size="small"
                  class="refresh-button masthead-icon-btn"
                  :loading="refreshing"
                  aria-label="刷新"
                  title="立即刷新"
                  @click="refresh(false, true)"
                >
                  <template #icon><n-icon :component="Refresh" :size="16" /></template>
                </n-button>
              </div>

              <div class="masthead-account">
                <span class="account-chip" title="当前登录：管理员">
                  <n-icon :component="User" :size="14" />
                  <span class="account-name">管理员</span>
                </span>
                <button type="button" class="masthead-logout" title="退出登录" aria-label="退出登录" @click="logout">
                  <n-icon :component="Logout" :size="16" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Tier 2: 场景导航条 -->
        <nav class="scene-nav-tier" aria-label="主场景导航">
          <div class="scene-nav-inner">
            <template v-for="(group, gIdx) in navGroups" :key="group.id">
              <span v-if="gIdx > 0" class="scene-group-divider" aria-hidden="true" />
              <div class="scene-group" role="group" :aria-label="group.label">
                <a
                  v-for="tab in group.items"
                  :key="tab.id"
                  :href="`#${tab.id}`"
                  :class="['nav-item scene-tab', { active: active === tab.id }]"
                  :aria-current="active === tab.id ? 'page' : undefined"
                  :aria-label="tab.label"
                  @click.prevent="navigate(tab.id)"
                >
                  <n-icon :component="tab.icon" :size="16" />
                  <span>{{ tab.label }}</span>
                  <span v-if="tab.id === 'providers' && coolingChannelCount > 0" class="nav-alert-pill" title="存在熔断冷却渠道">
                    {{ coolingChannelCount }}
                  </span>
                  <span v-else-if="tab.id === 'providers' && data.providers.length > 0" class="nav-count-pill">
                    {{ enabledChannelCount }}
                  </span>
                  <span v-else-if="tab.id === 'keys' && activeKeyCount > 0" class="nav-count-pill">
                    {{ activeKeyCount }}
                  </span>
                </a>
              </div>
            </template>
          </div>
        </nav>
      </header>

      <main id="console-main" ref="mainContent" class="workspace-body" tabindex="-1">
        <div class="workspace-stage">
          <ProvidersView v-if="active === 'providers'" @edit="editProvider" @navigate="navigate" />
          <KeysView v-else-if="active === 'keys'" @edit="editKey" />
          <ChannelGuideView v-else-if="active === 'channel-guide'" :provider-type="guideType" :types="data.types" @navigate="navigate" />
          <UsageView v-else-if="active === 'usage'" />
          <RequestsView v-else-if="active === 'requests'" />
          <DocsView v-else-if="active === 'docs'" :providers="data.providers" @navigate="navigate" @create-key="editKey(null)" />
          <ModelTestsView v-else-if="active === 'probes'" :providers="data.providers" />
          <PlaygroundView v-else-if="active === 'playground'" :providers="data.providers" :keys="data.keys" />
          <SettingsView v-else-if="active === 'settings'" @restored="refresh()" />
        </div>
      </main>
    </div>

    <ProviderDrawer v-if="providerShow" v-model:show="providerShow" :provider="selectedProvider" :types="data.types" @saved="refresh()" />
    <KeyModal v-if="keyShow" v-model:show="keyShow" :item="selectedKey" :providers="data.providers" @saved="refresh()" />
    <CommandPalette
      v-if="paletteShow"
      v-model:show="paletteShow"
      :providers="data.providers"
      :keys="data.keys"
      :base-url="baseUrl"
      @navigate="navigate"
      @edit-provider="editProvider"
      @edit-key="editKey"
      @refresh="refresh(false, true)"
    />
  </div>
</template>
