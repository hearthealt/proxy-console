import type { CloudflareQuota, Provider } from '@/types'

const utcDay = 86_400_000
const syncInterval = 5 * 60_000

export type QuotaAttempt = { at: number; updatedAt: Provider['updatedAt'] }

export function nextCloudflareQuotaTarget(providers: Provider[], attempts: ReadonlyMap<string, QuotaAttempt>, now: number) {
  const startOfDay = Math.floor(now / utcDay) * utcDay
  let target: Provider | undefined
  let oldest = Infinity
  for (const p of providers) {
    if (p.type !== 'cloudflare' || !p.enabled || !p.accountId || !p.apiKeySet) continue
    const snapshot = p.quota?.kind === 'cloudflare' ? p.quota.checkedAt : null
    const attempt = attempts.get(p.id)
    const lastAttempt = attempt && attempt.updatedAt === p.updatedAt ? attempt.at : 0
    // At UTC midnight, refresh again even if yesterday's snapshot is less than five minutes old.
    const last = Math.max(snapshot ?? 0, lastAttempt)
    if (last >= startOfDay && now - last < syncInterval) continue
    // Prefer the oldest check so a long list cannot starve later channels.
    if (last < oldest) { target = p; oldest = last }
  }
  return target
}

export function cloudflarePlanLabel(plan: CloudflareQuota['plan']) {
  if (plan === 'paid') return 'Workers Paid'
  if (plan === 'permission_required') return '缺少 Billing Read'
  // The current API also reports free when it did not recognize a paid subscription.
  if (plan === 'free') return '未发现付费订阅'
  return '套餐未确认'
}

export function cloudflareQuotaSource(source: CloudflareQuota['source']) {
  return source === 'cloudflare' ? '含账号用量' : '本站估算'
}

export function codingPlanUsageUrl(baseUrl: string) {
  return baseUrl.startsWith('https://api.z.ai/')
    ? 'https://z.ai/manage-apikey/apikey-list'
    : 'https://www.bigmodel.cn/coding-plan/personal/usage'
}
