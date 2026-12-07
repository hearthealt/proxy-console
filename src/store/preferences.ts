import { ref, watch } from 'vue'

const choices: Record<string, string[]> = {
  range: ['24h', '7d', '30d', 'all', 'custom'], channelState: ['all', 'attention', 'enabled', 'disabled'],
  statusFilter: ['success', 'error', 'disconnected'], channelType: ['workbuddy', 'openrouter', 'zai', 'doubao', 'cloudflare'],
  keyState: ['enabled', 'disabled', 'expired'], sourceFilter: ['client', 'playground', 'probe'],
  providerView: ['grid', 'table'],
}
function valid(name: string, value: unknown, fallback: unknown) {
  if (value === null) return fallback === null
  if (choices[name]) return typeof value === 'string' && choices[name].includes(value)
  if (name === 'customRange') return Array.isArray(value) && value.length === 2 && value.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0) && value[0] <= value[1]
  if (Array.isArray(fallback)) return Array.isArray(value) && value.length > 0 && value.length <= 100 && value.every(v => typeof v === 'string' && v.length <= 100)
  if (name === 'minDuration' || name === 'maxDuration') return typeof value === 'number' && Number.isFinite(value) && value >= 0
  if (fallback === null) return typeof value === 'string' && value.length <= 100
  return typeof value === typeof fallback && (typeof value !== 'string' || value.length <= 500)
}

// 存储只包含界面偏好，不保存凭据、密钥或调试正文。
export function preference<T>(name: string, fallback: T) {
  let initial = fallback
  try { const stored = JSON.parse(localStorage.getItem('station:' + name) || 'null'); if (valid(name, stored, fallback)) initial = stored } catch { /* 禁用本地存储时继续使用默认值。 */ }
  const value = ref<T>(initial)
  watch(value, v => { try { localStorage.setItem('station:' + name, JSON.stringify(v)) } catch { /* 偏好保存失败不影响操作。 */ } }, { deep: true })
  return value
}
