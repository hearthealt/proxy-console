import { onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowsShuffle, Key, ChartBar, ListDetails, Flask, Terminal2, Settings, Book2 } from '@vicons/tabler'

export const consoleRoutes = [
  { id: 'providers', label: '渠道', group: 'gateway', icon: ArrowsShuffle },
  { id: 'keys', label: 'API Keys', group: 'gateway', icon: Key },
  { id: 'usage', label: '用量统计', group: 'observe', icon: ChartBar },
  { id: 'requests', label: '请求记录', group: 'observe', icon: ListDetails },
  { id: 'probes', label: '模型检测', group: 'tools', icon: Flask },
  { id: 'playground', label: '在线调试', group: 'tools', icon: Terminal2 },
  { id: 'settings', label: '设置', group: 'system', icon: Settings },
  { id: 'docs', label: '使用文档', group: 'system', icon: Book2 },
] as const

export type ConsoleRouteId = typeof consoleRoutes[number]['id']
const isRoute = (value: string): value is ConsoleRouteId => consoleRoutes.some(route => route.id === value)

// 保留现有书签地址，路由变更统一在这里同步。
export function useConsoleRouter() {
  const fromHash = (): ConsoleRouteId => { const value = window.location.hash.slice(1); return isRoute(value) ? value : 'providers' }
  const active = ref<ConsoleRouteId>(fromHash())
  const navigate = (value: string) => { if (isRoute(value)) active.value = value }
  const hashChanged = () => { active.value = fromHash() }
  watch(active, value => {
    if (window.location.hash !== '#' + value) window.history.replaceState(null, '', '#' + value)
  })
  onMounted(() => window.addEventListener('hashchange', hashChanged))
  onUnmounted(() => window.removeEventListener('hashchange', hashChanged))
  return { active, navigate, tabs: consoleRoutes }
}
