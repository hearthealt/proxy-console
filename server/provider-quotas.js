import { createHash } from 'node:crypto';
import { HttpError, requireThat } from './errors.js';
import { abortable } from './upstream.js';
import { accountPath } from './providers/cloudflare/config.js';
import { validateEndpoint } from './providers/zai/config.js';

export const DAILY_FREE_NEURONS = 10000;

export const CODING_PLAN_TIERS = {
  lite: { label: 'Lite 轻量版', limit5h: 2000, limit7d: 10000 },
  pro: { label: 'Pro 专业版', limit5h: 12000, limit7d: 60000 },
  max: { label: 'Max 旗舰版', limit5h: 28000, limit7d: 140000 },
};

const codingPlanUrls = new Set([
  'https://open.bigmodel.cn/api/coding/paas/v4',
  'https://api.z.ai/api/coding/paas/v4',
]);

// 官方 $0.011 = 1,000 Neurons 折算的常见文本模型费率（每百万 [输入, 输出, 缓存输入] Tokens 消耗的 Neurons）。
const defaultCloudflareRates = [
  [/glm-4\.7-flash/i, [5455, 36364, 1091]],
  [/llama-3\.2-1b/i, [2455, 18182, 2455]],
  [/llama-3\.2-3b/i, [4636, 30909, 4636]],
  [/llama-3\.[13]-8b/i, [10000, 17273, 10000]],
  [/llama-3\.3-70b|llama-3\.1-70b/i, [26364, 204545, 26364]],
  [/deepseek-r1/i, [45455, 443636, 45455]],
  [/qwen3-30b|qwq-32b/i, [18182, 100000, 18182]],
  [/mistral-7b|gemma-7b/i, [10000, 17273, 10000]],
];
const fallbackCloudflareRate = [10000, 22000, 5000];

export function isCodingPlanUrl(baseUrl) {
  return codingPlanUrls.has(baseUrl);
}

export function utcDayWindow(now = Date.now()) {
  const d = new Date(now);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0);
  return { start, resetAt: start + 86400000 };
}

// 智谱官方规则：工作日（周一至周五）北京时间 14:00–18:00 为高峰原价，其余时段（含周末全天）享 5 折积分消耗。
export function isOffPeakBeijing(ts = Date.now()) {
  const bj = new Date(ts + 8 * 3600000);
  const day = bj.getUTCDay();
  const hour = bj.getUTCHours();
  return !(day >= 1 && day <= 5 && hour >= 14 && hour < 18);
}

function zaiModelRates(modelName = '') {
  const m = modelName.toLowerCase();
  if (m.includes('flash') || m.includes('air')) return [1.15, 0.28, 4];
  if (m.includes('glm-5.3')) return [6.9, 1.7, 24];
  return [4.6, 1.1, 16];
}

export function calculateZaiCredits(record, ts = record.ts) {
  const prompt = Number.isFinite(record.promptTokens) ? Math.max(0, record.promptTokens) : 0;
  const cached = Number.isFinite(record.cachedTokens) ? Math.min(prompt, Math.max(0, record.cachedTokens)) : 0;
  const uncached = Math.max(0, prompt - cached);
  const output = Number.isFinite(record.completionTokens) ? Math.max(0, record.completionTokens) : 0;
  if (!prompt && !output) return 0;
  const [inRate, cacheRate, outRate] = zaiModelRates(record.upstreamModel || record.model || '');
  const base = (uncached * inRate + cached * cacheRate + output * outRate) / 10000;
  return base * (isOffPeakBeijing(ts) ? 0.5 : 1);
}

async function readSmallJson(body, signal, maxBytes = 256 * 1024) {
  if (!body) return null;
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const part = await abortable(reader.read(), signal);
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) return null;
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  } finally {
    reader.cancel().catch(() => {});
  }
}

function credentialFingerprint(provider) {
  const raw = `${provider.type}:${provider.baseUrl}:${provider.accountId || ''}:${provider.apiKey || ''}`;
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

function detectWorkersPlan(subscriptions) {
  let hasPaidWorkers = false;
  for (const sub of subscriptions) {
    if (!sub || typeof sub !== 'object') continue;
    if (sub.state && !['Paid', 'Trial', 'Provisioned'].includes(sub.state)) continue;
    const planId = String(sub.rate_plan?.id || '').toLowerCase();
    const planName = String(sub.rate_plan?.public_name || '').toLowerCase();
    const scope = String(sub.rate_plan?.scope || '').toLowerCase();
    const combined = `${planId} ${planName} ${scope}`;
    if (!combined.includes('worker')) continue;
    if (planId === 'free' || planId === 'workers_free' || (combined.includes('free') && !(Number(sub.price) > 0))) continue;
    if (Number(sub.price) > 0 || /paid|unbound|bundled|enterprise/.test(combined)) {
      hasPaidWorkers = true;
      break;
    }
  }
  return hasPaidWorkers ? 'paid' : 'free';
}

export class ProviderQuotas {
  constructor(db, transport) {
    this.db = db;
    this.transport = transport;
    this.cloudflareRates = new Map();
    this.snapshots = new Map();
  }

  learnCloudflarePricing(items) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (typeof item?.name !== 'string' || !Array.isArray(item.properties)) continue;
      const priceProp = item.properties.find(p => p?.property_id === 'price' && Array.isArray(p.value));
      if (!priceProp) continue;
      let inNeurons = null, outNeurons = null, cacheNeurons = null;
      for (const entry of priceProp.value) {
        const unit = String(entry?.unit || '').toLowerCase();
        const price = Number(entry?.price);
        if (!Number.isFinite(price) || price < 0) continue;
        const neurons = Math.round((price / 0.011) * 1000);
        if (unit.includes('cache')) cacheNeurons = neurons;
        else if (unit.includes('input') || unit.includes('prompt')) inNeurons = neurons;
        else if (unit.includes('output') || unit.includes('completion')) outNeurons = neurons;
      }
      if (inNeurons != null || outNeurons != null) {
        const inR = inNeurons ?? fallbackCloudflareRate[0];
        const outR = outNeurons ?? fallbackCloudflareRate[1];
        this.cloudflareRates.set(item.name, [inR, outR, cacheNeurons ?? inR]);
      }
    }
  }

  neuronRateFor(modelName = '') {
    if (this.cloudflareRates.has(modelName)) return this.cloudflareRates.get(modelName);
    for (const [pattern, rate] of defaultCloudflareRates) {
      if (pattern.test(modelName)) return rate;
    }
    return fallbackCloudflareRate;
  }

  estimateNeurons(record) {
    const prompt = Number.isFinite(record.promptTokens) ? Math.max(0, record.promptTokens) : 0;
    const cached = Number.isFinite(record.cachedTokens) ? Math.min(prompt, Math.max(0, record.cachedTokens)) : 0;
    const uncached = Math.max(0, prompt - cached);
    const output = Number.isFinite(record.completionTokens) ? Math.max(0, record.completionTokens) : 0;
    if (!prompt && !output) return 0;
    const [inR, outR, cacheR] = this.neuronRateFor(record.upstreamModel || record.model || '');
    return (uncached * inR + cached * cacheR + output * outR) / 1_000_000;
  }

  localCloudflareUsage(providerId, utcStart) {
    if (!this.db || !providerId) return { neurons: 0, requests: 0, exhaustedUpstream: false };
    const rows = this.db.prepare('SELECT status, record FROM requests WHERE providerId=? AND ts>=?').all(providerId, utcStart);
    let neurons = 0;
    let requests = 0;
    let exhaustedUpstream = false;
    for (const row of rows) {
      let parsed;
      try { parsed = JSON.parse(row.record); } catch { continue; }
      requests++;
      neurons += this.estimateNeurons(parsed);
      if (Array.isArray(parsed.attempts) && parsed.attempts.some(a => a?.providerId === providerId && a?.upstreamReply?.code === 3036)) {
        exhaustedUpstream = true;
      }
    }
    return { neurons: Math.round(neurons), requests, exhaustedUpstream };
  }

  cloudflareSummary(provider, now = Date.now()) {
    const { start, resetAt } = utcDayWindow(now);
    const local = this.localCloudflareUsage(provider.id, start);
    const snap = this.snapshots.get(provider.id);
    const validSnap = snap && snap.fingerprint === credentialFingerprint(provider) ? snap : null;
    const sameUtcDay = Boolean(validSnap && validSnap.utcStart === start);

    const plan = validSnap?.plan || 'unknown';
    const planLabels = {
      free: 'Workers Free',
      paid: 'Workers Paid',
      permission_required: '需 Billing Read 权限',
      unknown: '待检测套餐',
    };
    const rawUsed = sameUtcDay && validSnap?.upstreamNeurons != null
      ? Math.max(validSnap.upstreamNeurons, local.neurons)
      : local.neurons;
    const usedNeurons = local.exhaustedUpstream ? Math.max(DAILY_FREE_NEURONS, rawUsed) : rawUsed;
    const dailyLimit = provider.dailyNeuronLimit || DAILY_FREE_NEURONS;
    const remainingFree = local.exhaustedUpstream ? 0 : Math.max(0, DAILY_FREE_NEURONS - usedNeurons);

    return {
      kind: 'cloudflare',
      plan,
      planLabel: planLabels[plan] || planLabels.unknown,
      usedNeurons,
      freeLimit: DAILY_FREE_NEURONS,
      dailyLimit,
      remainingNeurons: remainingFree,
      requestsToday: local.requests,
      exhausted: Boolean(local.exhaustedUpstream || remainingFree <= 0),
      source: sameUtcDay && validSnap?.upstreamNeurons != null ? 'cloudflare' : 'local',
      analyticsPermissionMissing: Boolean(validSnap?.analyticsPermissionMissing),
      freeQuotaOnly: Boolean(provider.freeQuotaOnly),
      resetAt,
      checkedAt: validSnap?.checkedAt || null,
    };
  }

  enforceCloudflareFreeLimit(provider, now = Date.now()) {
    if (!provider.freeQuotaOnly) return;
    const quota = this.cloudflareSummary(provider, now);
    const cap = Math.min(DAILY_FREE_NEURONS, provider.dailyNeuronLimit || DAILY_FREE_NEURONS);
    if (quota.exhausted || quota.usedNeurons >= cap) {
      throw Object.assign(
        new HttpError(429, `已触发本站 Cloudflare 每日免费额度保护（已用 ${quota.usedNeurons} / ${cap} Neurons，00:00 UTC 重置）`, 'rate_limit_exceeded'),
        { noGeneration: true },
      );
    }
  }

  zaiSummary(provider, now = Date.now()) {
    if (!isCodingPlanUrl(provider.baseUrl) && !provider.codingPlanTier) return null;
    const tierKey = provider.codingPlanTier || '';
    const tierInfo = CODING_PLAN_TIERS[tierKey] || null;
    const window5h = now - 5 * 3600000;
    const window7d = now - 7 * 86400000;
    const rows = this.db && provider.id
      ? this.db.prepare('SELECT ts, status, errorCode, record FROM requests WHERE providerId=? AND ts>=? ORDER BY ts ASC').all(provider.id, window7d)
      : [];

    let used5h = 0, used7d = 0, requests5h = 0, requests7d = 0;
    let oldestIn5h = null, rateLimitedAt = null;

    for (const row of rows) {
      let parsed;
      try { parsed = JSON.parse(row.record); } catch { continue; }
      const credits = calculateZaiCredits(parsed, row.ts);
      requests7d++;
      used7d += credits;
      if (row.ts >= window5h) {
        requests5h++;
        used5h += credits;
        if (credits > 0 && oldestIn5h == null) oldestIn5h = row.ts;
        if (row.status === 429 || row.errorCode === 'rate_limit' || row.errorCode === 'rate_limit_exceeded') {
          rateLimitedAt = row.ts;
        }
      }
    }

    const round = v => Math.round(v * 100) / 100;
    const u5 = round(used5h);
    const u7 = round(used7d);
    const snap = this.snapshots.get(provider.id);
    const validSnap = snap && snap.fingerprint === credentialFingerprint(provider) ? snap : null;

    return {
      kind: 'zai_coding',
      tier: tierKey,
      tierLabel: tierInfo ? tierInfo.label : 'Coding Plan（未设规格）',
      used5h: u5,
      limit5h: tierInfo ? tierInfo.limit5h : null,
      remaining5h: tierInfo ? round(Math.max(0, tierInfo.limit5h - u5)) : null,
      used7d: u7,
      limit7d: tierInfo ? tierInfo.limit7d : null,
      remaining7d: tierInfo ? round(Math.max(0, tierInfo.limit7d - u7)) : null,
      requests5h,
      requests7d,
      offPeakNow: isOffPeakBeijing(now),
      nextRecoveryAt: oldestIn5h != null ? oldestIn5h + 5 * 3600000 : null,
      rateLimitedAt,
      keyVerified: Boolean(validSnap?.keyVerified),
      checkedAt: validSnap?.checkedAt || null,
    };
  }

  summary(provider, now = Date.now()) {
    if (provider.type === 'cloudflare') return this.cloudflareSummary(provider, now);
    if (provider.type === 'zai') return this.zaiSummary(provider, now);
    return undefined;
  }

  async inspectCloudflare(provider, adapters, signal, now = Date.now()) {
    accountPath(provider);
    const transport = adapters?.cloudflare?.transport || this.transport;
    requireThat(transport, '传输层尚未就绪', 500);
    const headers = { Accept: 'application/json', Authorization: `Bearer ${provider.apiKey}` };
    const { start } = utcDayWindow(now);
    const startIso = new Date(start).toISOString();
    const endIso = new Date(now).toISOString();

    const graphqlQuery = {
      query: 'query ($accountTag: string!, $start: Time!, $end: Time!) { viewer { accounts(filter: { accountTag: $accountTag }) { aiInferenceAdaptiveGroups(limit: 1000, filter: { datetime_geq: $start, datetime_leq: $end }) { sum { totalNeurons } } } } }',
      variables: { accountTag: provider.accountId, start: startIso, end: endIso },
    };

    const [subOutcome, gqlOutcome] = await Promise.allSettled([
      abortable(transport.request(provider, `/accounts/${provider.accountId}/subscriptions`, { method: 'GET', headers, signal }), signal),
      abortable(transport.request(provider, '/graphql', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(graphqlQuery),
        signal,
      }), signal),
    ]);

    let plan = 'unknown';
    if (subOutcome.status === 'fulfilled') {
      const res = subOutcome.value;
      if (res.ok) {
        const json = await readSmallJson(res.body, signal);
        if (json?.success === true && Array.isArray(json.result)) plan = detectWorkersPlan(json.result);
      } else {
        void res.body?.cancel().catch(() => {});
        if (res.status === 401 || res.status === 403) plan = 'permission_required';
      }
    }

    let upstreamNeurons = null;
    let analyticsPermissionMissing = false;
    if (gqlOutcome.status === 'fulfilled') {
      const res = gqlOutcome.value;
      if (res.ok) {
        const json = await readSmallJson(res.body, signal);
        const groups = json?.data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups;
        if (!json?.errors?.length && Array.isArray(groups)) {
          upstreamNeurons = Math.round(groups.reduce((s, g) => s + (Number(g?.sum?.totalNeurons) || 0), 0));
        } else if (json?.errors?.length) {
          analyticsPermissionMissing = true;
        }
      } else {
        void res.body?.cancel().catch(() => {});
        if (res.status === 401 || res.status === 403) analyticsPermissionMissing = true;
      }
    }

    if (subOutcome.status === 'rejected' && gqlOutcome.status === 'rejected') {
      if (signal.aborted) throw new HttpError(504, '检测 Cloudflare 套餐与配额超时', 'upstream_timeout');
      throw new HttpError(502, '无法连接 Cloudflare 检测套餐与配额', 'upstream_error');
    }

    this.snapshots.set(provider.id, {
      fingerprint: credentialFingerprint(provider),
      plan,
      upstreamNeurons,
      analyticsPermissionMissing,
      utcStart: start,
      checkedAt: Date.now(),
    });
    return this.cloudflareSummary(provider, Date.now());
  }

  async inspectZai(provider, adapters, signal, now = Date.now()) {
    validateEndpoint(provider.baseUrl);
    requireThat(provider.apiKey, '请先保存智谱 / Z.ai API Key');
    if (adapters?.zai?.models) {
      await adapters.zai.models(provider, signal);
    }
    this.snapshots.set(provider.id, {
      fingerprint: credentialFingerprint(provider),
      keyVerified: true,
      checkedAt: Date.now(),
    });
    return this.zaiSummary({ ...provider, codingPlanTier: provider.codingPlanTier || '' }, now) || {
      kind: 'zai_coding',
      tier: '',
      tierLabel: '标准开放平台 API',
      used5h: 0,
      limit5h: null,
      remaining5h: null,
      used7d: 0,
      limit7d: null,
      remaining7d: null,
      requests5h: 0,
      requests7d: 0,
      offPeakNow: isOffPeakBeijing(now),
      nextRecoveryAt: null,
      rateLimitedAt: null,
      keyVerified: true,
      checkedAt: Date.now(),
    };
  }

  async inspect(provider, adapters, signal) {
    if (provider.type === 'cloudflare') return this.inspectCloudflare(provider, adapters, signal);
    if (provider.type === 'zai') return this.inspectZai(provider, adapters, signal);
    throw new HttpError(400, '当前渠道类型不支持配额检测');
  }
}
