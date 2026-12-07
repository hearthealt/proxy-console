import type { ApiKey, CloudflareQuota, Provider } from '@/types'

export type ProviderAttention =
  | { kind: 'cooldown'; until: number; error?: string | null }
  | { kind: 'renewal'; at?: number; error?: string | null }
  | { kind: 'quota'; scope: 'free' | 'guard' | '5h' | '7d'; remaining: number; limit: number; source: CloudflareQuota['source'] }

export function isProviderCooling(provider: Provider, now: number) {
  return (provider.health?.openUntil ?? 0) > now
}

export function providerAttention(provider: Provider, now: number): ProviderAttention[] {
  if (!provider.enabled) return []
  const reasons: ProviderAttention[] = []
  const health = provider.health
  if (health && isProviderCooling(provider, now)) {
    reasons.push({ kind: 'cooldown', until: health.openUntil, error: health.lastError })
  }
  if (provider.lastRefreshOk === false) {
    reasons.push({ kind: 'renewal', at: provider.lastRefreshAt, error: provider.lastRefreshError })
  }

  function lowQuota(scope: Extract<ProviderAttention, { kind: 'quota' }>['scope'], remaining: number | null, limit: number | null, source: CloudflareQuota['source']) {
    if (remaining == null || limit == null || !Number.isFinite(remaining) || !Number.isFinite(limit) || limit <= 0 || remaining < 0 || remaining > limit * 0.2) return
    reasons.push({ kind: 'quota', scope, remaining, limit, source })
  }
  const quota = provider.quota
  if (quota?.kind === 'cloudflare' && quota.resetAt > now) {
    if (quota.freeQuotaOnly) {
      // Use the gateway's protection line, which may be below the free tier limit.
      const limit = Math.min(quota.freeLimit, quota.dailyLimit)
      if (Number.isFinite(quota.usedNeurons)) lowQuota('guard', Math.max(0, limit - quota.usedNeurons), limit, quota.source)
    } else {
      lowQuota('free', quota.remainingNeurons, quota.freeLimit, quota.source)
    }
  } else if (quota?.kind === 'zai_coding') {
    lowQuota('5h', quota.remaining5h, quota.limit5h, 'local')
    lowQuota('7d', quota.remaining7d, quota.limit7d, 'local')
  }
  return reasons
}

export const disableImpactOrder = ['lost', 'cooling', 'backup'] as const
export type DisableImpactStatus = typeof disableImpactOrder[number]
export interface DisableImpactRow {
  id: string
  keyName: string
  keyPrefix: string
  model: string
  status: DisableImpactStatus
}

// Compare saved routes, not credentials or live upstream availability.
export function providerDisableImpact(target: Provider, providers: readonly Provider[], keys: readonly ApiKey[], now: number): DisableImpactRow[] {
  if (!target.enabled || !target.models.length) return []
  const models = new Map(target.models.map(({ id }) => [id, { ready: new Set<string>(), cooling: new Set<string>() }]))
  for (const p of providers) {
    if (p.id === target.id || !p.enabled) continue
    const group = isProviderCooling(p, now) ? 'cooling' : 'ready'
    for (const { id } of p.models) models.get(id)?.[group].add(p.id)
  }

  const rows: Record<DisableImpactStatus, DisableImpactRow[]> = { lost: [], cooling: [], backup: [] }
  for (const key of keys) {
    if (!key.enabled || (key.expiresAt && key.expiresAt <= now) || !key.providerIds.includes(target.id)) continue
    const authorized = new Set(key.providerIds)
    const whitelist = new Set(key.modelAllowlist)
    const hasAuthorized = (ids: ReadonlySet<string>) => {
      for (const id of ids) if (authorized.has(id)) return true
      return false
    }
    for (const [model, alternatives] of models) {
      if (whitelist.size && !whitelist.has(model)) continue
      const status = hasAuthorized(alternatives.ready) ? 'backup' : hasAuthorized(alternatives.cooling) ? 'cooling' : 'lost'
      rows[status].push({ id: JSON.stringify([key.id, model]), keyName: key.name, keyPrefix: key.prefix, model, status })
    }
  }
  return disableImpactOrder.flatMap(status => rows[status])
}
