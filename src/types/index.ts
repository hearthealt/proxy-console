export type ProviderType = 'workbuddy' | 'openrouter' | 'zai' | 'doubao' | 'cloudflare'
export interface ModelMapping { id: string; upstream: string }

export interface CloudflareQuota {
  kind: 'cloudflare'
  plan: 'free' | 'paid' | 'permission_required' | 'unknown'
  planLabel: string
  usedNeurons: number
  freeLimit: number
  dailyLimit: number
  remainingNeurons: number
  requestsToday: number
  exhausted: boolean
  source: 'cloudflare' | 'local'
  analyticsPermissionMissing: boolean
  freeQuotaOnly: boolean
  resetAt: number
  checkedAt: number | null
}

export interface ZaiCodingQuota {
  kind: 'zai_coding'
  tier: string
  tierLabel: string
  used5h: number
  limit5h: number | null
  remaining5h: number | null
  used7d: number
  limit7d: number | null
  remaining7d: number | null
  requests5h: number
  requests7d: number
  offPeakNow: boolean
  nextRecoveryAt: number | null
  rateLimitedAt: number | null
  keyVerified: boolean
  checkedAt: number | null
}

export type ProviderQuota = CloudflareQuota | ZaiCodingQuota

export interface Provider {
  id: string; slug: string; name: string; type: ProviderType; enabled: boolean; priority: number
  baseUrl: string; proxy: string; proxyAuthenticated?: boolean; timeoutMs: number; models: ModelMapping[]
  accessToken?: string; refreshToken?: string; accessTokenSet?: boolean; refreshTokenSet?: boolean
  userId?: string; uin?: string; expiresAt?: number | null; clientVersion?: string; userAgent?: string; systemPrompt?: string
  apiKey?: string; apiKeySet?: boolean; accountId?: string; referer?: string; title?: string; autoModelId?: string
  freeQuotaOnly?: boolean; dailyNeuronLimit?: number; codingPlanTier?: string; quota?: ProviderQuota
  cookie?: string; cookieSet?: boolean; botId?: string; deviceId?: string; webId?: string; fp?: string; chromiumVersion?: string
  pcVersion?: string; versionCode?: number; runtimeVersion?: string; deepThink?: boolean
  freeModels?: string[]; fetchFreeModels?: boolean; trackLatency?: boolean; modelTimeoutMs?: number
  createdAt?: number; updatedAt?: number; clearSecrets?: string[]
  headerTimeoutMs?: number; firstTokenTimeoutMs?: number; idleTimeoutMs?: number
  failover?: boolean; failureThreshold?: number; cooldownMs?: number
  health?: { failures: number; openUntil: number; lastError: string | null }
  lastRefreshAt?: number; lastRefreshOk?: boolean; lastRefreshError?: string | null
}
export interface ApiKey {
  id: string; name: string; prefix: string; enabled: boolean; providerIds: string[]
  expiresAt: number | null; rpm: number; requestLimit: number; used: number; createdAt: number; lastUsedAt?: number
  modelAllowlist?: string[]; concurrency?: number; dailyRequests?: number; monthlyRequests?: number
  dailyTokens?: number; monthlyTokens?: number; dailyBudget?: number; monthlyBudget?: number; active?: number
  usage?: { daily: QuotaUsage; monthly: QuotaUsage }
  rotatedAt?: number
}
export interface QuotaUsage { requests: number; tokens: number; cost: number; unknownTokens: number; unknownCost: number }
export interface Summary {
  requests: number; success: number; errors: number; successRate: number | null
  promptTokens: number | null; completionTokens: number | null; totalTokens: number | null; reasoningTokens: number | null; cachedTokens: number | null; cacheWriteTokens: number | null; cost: number | null
  disconnected?: number; costSamples?: number; totalTokensSamples?: number; cachedTokensSamples?: number
  avgDurationMs: number | null; p95DurationMs: number | null; avgFirstTokenMs: number | null
}
export interface GroupSummary extends Summary { id: string; name: string }
export type UsageGroup = 'providers' | 'models' | 'keys'
export interface Stats extends Summary {
  buckets: { ts: number; requests: number; errors: number; disconnected?: number; tokens: number }[]
  providers: GroupSummary[]; keys: GroupSummary[]; models: GroupSummary[]
}
export interface UsageRecord {
  id: string; ts: number; providerId?: string; providerName?: string; keyId: string; keyName: string
  model: string; upstreamModel?: string; stream: boolean; status: number; ok: boolean
  durationMs: number; firstTokenMs: number | null; client: string; errorCode?: string
  promptTokens?: number | null; completionTokens?: number | null; totalTokens?: number | null; reasoningTokens?: number | null; cost?: number | null
  cachedTokens?: number | null; cacheWriteTokens?: number | null; cacheHitRate?: number | null
  inputAudioTokens?: number | null; inputImageTokens?: number | null; outputAudioTokens?: number | null
  acceptedPredictionTokens?: number | null; rejectedPredictionTokens?: number | null
  upstreamCost?: number | null; inputCost?: number | null; outputCost?: number | null; credit?: number | null
  messageCount?: number | null; maxTokens?: number | null; temperature?: number | null
  finishReason?: string | null; upstreamResponseId?: string
  usageDetails?: Record<string, unknown> | null
  source?: string; attempts?: { providerId: string; providerName: string; durationMs: number; status: number; errorCode?: string }[]
}
export interface Bootstrap {
  providers: Provider[]; keys: ApiKey[]; types: { type: ProviderType; label: string; defaults: Provider; baseUrlOptions?: { label: string; value: string; defaultModel?: string }[]; capabilities?: { discover: boolean; refresh: boolean; quota?: boolean } }[]
}
export interface Probe { providerId: string; model: string; ts: number; ok: boolean; status: number; firstTokenMs: number | null; durationMs: number; errorCode: string | null; upstreamModel?: string }
