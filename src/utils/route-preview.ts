import type { ApiKey, Provider } from '@/types'

export interface RoutePreviewRow {
  id: string
  name: string
  slug: string
  priority: number
  upstream: string | undefined
  status: '首选' | '候补' | '排除'
  reason: string | undefined
}

// 沿用网关的候选排序；实时限额与上游结果不在快照中判断。
export function previewRoute(providers: readonly Provider[], key: ApiKey, model: string, endpointId: string, now: number): RoutePreviewRow[] {
  const keyIssue = !key.enabled ? '密钥已停用'
    : key.expiresAt && key.expiresAt <= now ? '密钥已过期'
    : key.modelAllowlist?.length && !key.modelAllowlist.includes(model) ? '不在模型白名单'
    : undefined
  const allowed = new Set(key.providerIds)
  let attempts = 0
  let stopsFailover = false

  return providers.map(provider => ({ provider, mapping: provider.models.find(m => m.id === model) }))
    .filter(({ provider, mapping }) => endpointId ? provider.id === endpointId : Boolean(mapping))
    .sort((a, b) => a.provider.priority - b.provider.priority)
    .map(({ provider, mapping }) => {
      const { id, name, priority } = provider
      const reason = keyIssue || (!provider.enabled ? '渠道已停用'
        : !allowed.has(id) ? '密钥未授权此渠道'
        : !mapping ? '渠道未配置此模型'
        : (provider.health?.openUntil ?? 0) > now ? '熔断冷却中'
        : attempts >= 5 ? '超出单次尝试上限（5 个）'
        : stopsFailover ? '前序渠道未开启故障切换'
        : undefined)
      let status: RoutePreviewRow['status'] = '排除'
      if (!reason) {
        status = attempts++ === 0 ? '首选' : '候补'
        stopsFailover = !provider.failover
      }
      return { id, name, slug: provider.slug || id, priority, upstream: mapping?.upstream, status, reason }
    })
}
