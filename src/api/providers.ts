import { mutate } from './client'
import type { Provider, ProviderQuota } from '@/types'

export const createProvider = (body: Partial<Provider>) => mutate<Provider>('/providers', 'POST', body)
export const updateProvider = (id: string, body: Partial<Provider>) => mutate<Provider>('/providers/' + id, 'PATCH', body)
export const deleteProvider = (id: string) => mutate('/providers/' + id, 'DELETE')
export const resetProvider = (id: string) => mutate('/providers/' + id + '/reset', 'POST')
export const discoverModels = (id: string) => mutate<{ models: string[] }>('/providers/' + id + '/models', 'POST')
export const refreshProvider = (id: string) => mutate<Provider>('/providers/' + id + '/refresh', 'POST')
export const inspectProviderQuota = (id: string) => mutate<{ quota: ProviderQuota }>('/providers/' + id + '/quota', 'POST')
