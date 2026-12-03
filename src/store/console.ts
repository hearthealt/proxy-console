import { computed, inject, onScopeDispose, provide, ref, watch, type InjectionKey, type Ref } from 'vue'
import { getBootstrap, getRequests, getStats } from '@/api/console'
import { inspectProviderQuota } from '@/api/providers'
import { preference } from './preferences'
import type { Bootstrap, Stats, UsageRecord } from '@/types'
import type { ConsoleRouteId } from '@/router'

function createConsoleStore(active: Ref<ConsoleRouteId>) {
  const data = ref<Bootstrap>({ providers: [], keys: [], types: [] }), loading = ref(false)
  const stats = ref<Stats | null>(null), records = ref<UsageRecord[]>([]), total = ref(0), page = ref(1)
  const pending = ref(new Set<string>()), autoRefresh = preference('autoRefresh', true)
  const range = preference('range', '24h'), providerFilter = preference<string | null>('providerFilter', null), keyFilter = preference<string | null>('keyFilter', null), statusFilter = preference<string | null>('statusFilter', null)
  const modelFilter = preference('modelFilter', ''), errorFilter = preference('errorFilter', ''), minDuration = preference<number | null>('minDuration', null), maxDuration = preference<number | null>('maxDuration', null)
  const customRange = preference<[number, number] | null>('customRange', null)
  const sourceFilter = preference<string | null>('sourceFilter', null), requestIdFilter = preference('requestIdFilter', '')
  const requestFields = preference('requestFields', ['ts', 'providerName', 'keyName', 'model', 'ok', 'durationMs', 'totalTokens'])
  const query = computed(() => {
    const params = new URLSearchParams({ range: range.value, page: String(page.value), pageSize: '20' })
    if (providerFilter.value) params.set('providerId', providerFilter.value)
    if (keyFilter.value) params.set('keyId', keyFilter.value)
    if (statusFilter.value) params.set('status', statusFilter.value)
    if (modelFilter.value) params.set('model', modelFilter.value)
    if (errorFilter.value) params.set('errorCode', errorFilter.value)
    if (sourceFilter.value) params.set('source', sourceFilter.value)
    if (requestIdFilter.value.trim()) params.set('id', requestIdFilter.value.trim())
    if (minDuration.value != null) params.set('minDuration', String(minDuration.value))
    if (maxDuration.value != null) params.set('maxDuration', String(maxDuration.value))
    if (range.value === 'custom' && customRange.value) { params.set('from', String(customRange.value[0])); params.set('to', String(customRange.value[1])) }
    return params.toString()
  })
  const providerOptions = computed(() => data.value.providers.map(p => ({ label: p.name, value: p.id })))
  const keyOptions = computed(() => data.value.keys.map(k => ({ label: k.name, value: k.id })))
  const now = ref(Date.now())
  let clock: ReturnType<typeof setTimeout> | undefined
  const tick = () => {
    const current = Date.now()
    if (current === now.value) scheduleClock()
    else now.value = current
  }
  function scheduleClock() {
    clearTimeout(clock)
    let next = Infinity
    for (const p of data.value.providers) if (p.health?.openUntil && p.health.openUntil > now.value) next = Math.min(next, p.health.openUntil)
    for (const k of data.value.keys) if (k.expiresAt && k.expiresAt > now.value) next = Math.min(next, k.expiresAt)
    if (Number.isFinite(next)) clock = setTimeout(tick, Math.min(2_147_483_647, Math.max(1, next - Date.now())))
  }
  watch([data, now], scheduleClock)
  document.addEventListener('visibilitychange', tick)
  onScopeDispose(() => { clearTimeout(clock); document.removeEventListener('visibilitychange', tick) })
  const quotaRequests = new Map<string, ReturnType<typeof inspectProviderQuota>>()
  function inspectQuota(id: string) {
    const updatedAt = data.value.providers.find(p => p.id === id)?.updatedAt
    const key = JSON.stringify([id, updatedAt])
    const running = quotaRequests.get(key)
    if (running) return running
    const request = inspectProviderQuota(id).finally(() => quotaRequests.delete(key))
    quotaRequests.set(key, request)
    return request
  }
  let generation = 0, bootstrapGeneration = 0
  async function loadData() {
    const current = ++bootstrapGeneration
    const result = await getBootstrap()
    if (current !== bootstrapGeneration) return
    tick()
    // 内容没变化时保留原对象，避免静默刷新引起表格重绘。
    if (JSON.stringify(result) !== JSON.stringify(data.value)) data.value = result
  }
  async function loadView() {
    const current = ++generation
    if (active.value === 'usage') {
      const result = await getStats(query.value)
      if (current === generation) stats.value = result
    } else if (active.value === 'requests') {
      const result = await getRequests(query.value)
      if (current !== generation) return
      const lastPage = Math.max(1, Math.ceil(result.total / 20))
      if (page.value > lastPage) { page.value = lastPage; return }
      total.value = result.total; records.value = result.records
    }
  }
  const invalidate = () => { generation++; bootstrapGeneration++ }
  return { data, now, loading, stats, records, total, page, pending, autoRefresh, range, providerFilter, keyFilter, statusFilter, modelFilter, errorFilter, minDuration, maxDuration, customRange, sourceFilter, requestIdFilter, requestFields, query, providerOptions, keyOptions, inspectQuota, loadData, loadView, invalidate }
}

const consoleStoreKey: InjectionKey<ReturnType<typeof createConsoleStore>> = Symbol('consoleStore')
export function provideConsoleStore(active: Ref<ConsoleRouteId>) { const store = createConsoleStore(active); provide(consoleStoreKey, store); return store }
export function useConsoleStore() {
  const store = inject(consoleStoreKey)
  if (!store) throw new Error('管理状态尚未初始化')
  return store
}
