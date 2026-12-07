import { api } from './client'
import type { Bootstrap, Stats, UsageRecord } from '@/types'

export const getBootstrap = () => api<Bootstrap>('/bootstrap')
export const getStats = (query: string, signal?: AbortSignal) => api<Stats>('/stats?' + query, { signal })
export const getRequests = (query: string, signal?: AbortSignal) => api<{ total: number; records: UsageRecord[] }>('/requests?' + query, { signal })
