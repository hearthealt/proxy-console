import { computed, inject, onScopeDispose, provide, ref, watch, type InjectionKey, type Ref } from 'vue'
import { getBootstrap, getRequests, getStats } from '@/api/console'
import { inspectProviderQuota } from '@/api/providers'
import { preference } from './preferences'
import type { Bootstrap, Stats, UsageGroup, UsageRecord } from '@/types'
import type { ConsoleRouteId } from '@/router'

export const defaultRequestFields: readonly string[] = ['ts', 'client', 'providerName', 'keyName', 'model', 'ok', 'durationMs', 'totalTokens']

function createConsoleStore(active: Ref<ConsoleRouteId>) {
  const data = ref<Bootstrap>({ providers: [], keys: [], types: [] }), loading = ref(false)
  const stats = ref<Stats | null>(null), records = ref<UsageRecord[]>([]), total = ref(0), page = ref(1)
  const pending = ref(new Set<string>()), autoRefresh = preference('autoRefresh', true)
  const range = preference('range', '24h'), providerFilter = preference<string | null>('providerFilter', null), keyFilter = preference<string | null>('keyFilter', null), statusFilter = preference<string | null>('statusFilter', null)
  const modelFilter = preference('modelFilter', ''), errorFilter = preference('errorFilter', ''), minDuration = preference<number | null>('minDuration', null), maxDuration = preference<number | null>('maxDuration', null)
  const customRange = preference<[number, number] | null>('customRange', null)
  const sourceFilter = preference<string | null>('sourceFilter', null), requestIdFilter = preference('requestIdFilter', '')
  const requestFields = preference('requestFields', [...defaultRequestFields])
  const pageSize = 20
  const immediateFilters = computed(() => {
    const params = new URLSearchParams({ range: range.value })
    if (providerFilter.value) params.set('providerId', providerFilter.value)
    if (keyFilter.value) params.set('keyId', keyFilter.value)
    if (statusFilter.value) params.set('status', statusFilter.value)
    if (sourceFilter.value) params.set('source', sourceFilter.value)
    if (range.value === 'custom' && customRange.value) { params.set('from', String(customRange.value[0])); params.set('to', String(customRange.value[1])) }
    return params.toString()
  })
  const typedFilters = computed(() => {
    const params = new URLSearchParams()
    if (modelFilter.value) params.set('model', modelFilter.value)
    if (errorFilter.value) params.set('errorCode', errorFilter.value)
    if (requestIdFilter.value.trim()) params.set('id', requestIdFilter.value.trim())
    if (minDuration.value != null) params.set('minDuration', String(minDuration.value))
    if (maxDuration.value != null) params.set('maxDuration', String(maxDuration.value))
    return params.toString()
  })
  const draftFilters = computed(() => [immediateFilters.value, typedFilters.value].filter(Boolean).join('&'))
  const appliedFilters = ref(draftFilters.value)
  let filterTimer: ReturnType<typeof setTimeout> | undefined
  watch([active, immediateFilters, typedFilters], ([route, immediate], [lastRoute, lastImmediate]) => {
    clearTimeout(filterTimer)
    const apply = () => {
      if (route === lastRoute && appliedFilters.value === draftFilters.value) return
      page.value = 1
      appliedFilters.value = draftFilters.value
    }
    if (route !== lastRoute || immediate !== lastImmediate) apply()
    else filterTimer = setTimeout(apply, 350)
  })
  const query = computed(() => `${appliedFilters.value}&page=${page.value}&pageSize=${pageSize}`)
  const viewRequest = computed(() => active.value === 'usage' || active.value === 'requests' ? `${active.value}:${query.value}` : '')
  function applyUsageGroup(group: UsageGroup, id: string) {
    if (group === 'providers') providerFilter.value = id
    else if (group === 'keys') keyFilter.value = id
    else modelFilter.value = id
    // 路由切换立即应用全部筛选；等待请求期间不显示上次留下的记录。
    page.value = 1
    records.value = []
    total.value = 0
  }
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
    for (const p of data.value.providers) {
      if (p.health?.openUntil && p.health.openUntil > now.value) next = Math.min(next, p.health.openUntil)
      const quota = p.quota
      if (p.enabled && quota?.kind === 'cloudflare' && quota.resetAt > now.value) next = Math.min(next, quota.resetAt)
    }
    for (const k of data.value.keys) if (k.expiresAt && k.expiresAt > now.value) next = Math.min(next, k.expiresAt)
    if (Number.isFinite(next)) clock = setTimeout(tick, Math.min(2_147_483_647, Math.max(1, next - Date.now())))
  }
  watch([data, now], scheduleClock)
  document.addEventListener('visibilitychange', tick)
  onScopeDispose(() => { clearTimeout(clock); clearTimeout(filterTimer); document.removeEventListener('visibilitychange', tick) })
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
  let bootstrapGeneration = 0
  async function loadData() {
    const current = ++bootstrapGeneration
    const result = await getBootstrap()
    if (current !== bootstrapGeneration) return
    tick()
    // 内容没变化时保留原对象，避免静默刷新引起表格重绘。
    if (JSON.stringify(result) !== JSON.stringify(data.value)) data.value = result
  }
  let running: { key: string; controller: AbortController; promise: Promise<void> } | undefined
  function loadView() {
    const key = viewRequest.value
    if (key && running?.key === key) return running.promise
    running?.controller.abort()
    if (!key) { running = undefined; return Promise.resolve() }

    const route = active.value, params = query.value
    const controller = new AbortController()
    const { signal } = controller
    const current = () => !signal.aborted && key === viewRequest.value
    const promise = (async () => {
      if (route === 'usage') {
        const result = await getStats(params, signal)
        if (current()) stats.value = result
      } else {
        const result = await getRequests(params, signal)
        if (!current()) return
        total.value = result.total
        const lastPage = Math.max(1, Math.ceil(result.total / pageSize))
        if (page.value > lastPage) { page.value = lastPage; return }
        records.value = result.records
      }
    })().catch(error => { if (current()) throw error }).finally(() => {
      if (running?.controller === controller) running = undefined
    })
    running = { key, controller, promise }
    return promise
  }
  const invalidate = () => { running?.controller.abort(); running = undefined; bootstrapGeneration++ }
  return { data, now, loading, stats, records, total, page, pageSize, pending, autoRefresh, range, providerFilter, keyFilter, statusFilter, modelFilter, errorFilter, minDuration, maxDuration, customRange, sourceFilter, requestIdFilter, requestFields, query, viewRequest, providerOptions, keyOptions, applyUsageGroup, inspectQuota, loadData, loadView, invalidate }
}

const consoleStoreKey: InjectionKey<ReturnType<typeof createConsoleStore>> = Symbol('consoleStore')
export function provideConsoleStore(active: Ref<ConsoleRouteId>) { const store = createConsoleStore(active); provide(consoleStoreKey, store); return store }
export function useConsoleStore() {
  const store = inject(consoleStoreKey)
  if (!store) throw new Error('管理状态尚未初始化')
  return store
}
