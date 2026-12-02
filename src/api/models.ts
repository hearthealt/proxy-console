import { api } from './client'
import type { Probe } from '@/types'

export const getProbes = () => api<{ records: Probe[]; running: boolean }>('/probes')
export const testModels = (providerId: string, models: string[], signal: AbortSignal) => api('/probes', { method: 'POST', body: JSON.stringify({ providerId, models }), signal })
