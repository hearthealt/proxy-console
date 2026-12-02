import { api } from './client'
import type { Bootstrap, Stats, UsageRecord } from '@/types'

export const getBootstrap = () => api<Bootstrap>('/bootstrap')
export const getStats = (query: string) => api<Stats>('/stats?' + query)
export const getRequests = (query: string) => api<{ total: number; records: UsageRecord[] }>('/requests?' + query)
