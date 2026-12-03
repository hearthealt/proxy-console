import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ArrowsShuffle, Key, ChartBar, ListDetails, Flask, Terminal2, Settings, Book2, PlugConnected } from '@vicons/tabler'
import type { ProviderType } from '@/types'

const guideRoute = 'channel-guide'
export const channelGuideHref = (type?: ProviderType) => '#' + guideRoute + (type ? '/' + type : '')

export const consoleRoutes = [
  { id: 'providers', label: '渠道', group: 'gateway', icon: ArrowsShuffle },
  { id: 'keys', label: 'API Keys', group: 'gateway', icon: Key },
  { id: guideRoute, label: '渠道接入', group: 'gateway', icon: PlugConnected },
  { id: 'usage', label: '用量统计', group: 'observe', icon: ChartBar },
  { id: 'requests', label: '请求记录', group: 'observe', icon: ListDetails },
  { id: 'probes', label: '模型检测', group: 'tools', icon: Flask },
  { id: 'playground', label: '在线调试', group: 'tools', icon: Terminal2 },
  { id: 'settings', label: '设置', group: 'system', icon: Settings },
  { id: 'docs', label: '使用文档', group: 'system', icon: Book2 },
] as const

export type ConsoleRouteId = typeof consoleRoutes[number]['id']
const isRoute = (value: string): value is ConsoleRouteId => consoleRoutes.some(route => route.id === value)

// 保留现有书签；指南支持 #channel-guide/<渠道类型> 直达。
export function useConsoleRouter() {
  const hash = ref(window.location.hash.slice(1))
  const guideMatch = computed(() => /^channel-guide\/([a-z]+)$/.exec(hash.value))
  const active = computed<ConsoleRouteId>(() => guideMatch.value ? guideRoute : isRoute(hash.value) ? hash.value : 'providers')
  const guideType = computed(() => guideMatch.value?.[1])
  function navigate(value: string) {
    if (!isRoute(value)) return
    if (window.location.hash !== '#' + value) window.history.replaceState(null, '', '#' + value)
    hash.value = value
  }
  const hashChanged = () => { hash.value = window.location.hash.slice(1) }
  onMounted(() => window.addEventListener('hashchange', hashChanged))
  onUnmounted(() => window.removeEventListener('hashchange', hashChanged))
  return { active, guideType, navigate, tabs: consoleRoutes }
}
