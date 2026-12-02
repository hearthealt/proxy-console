import { mutate } from './client'
import type { ApiKey } from '@/types'

interface KeyResult { key: ApiKey; secret?: string }
export const createKey = (body: Partial<ApiKey>) => mutate<KeyResult>('/keys', 'POST', body)
export const updateKey = (id: string, body: Partial<ApiKey>) => mutate<KeyResult>('/keys/' + id, 'PATCH', body)
export const deleteKey = (id: string) => mutate('/keys/' + id, 'DELETE')
export const rotateKey = (id: string) => mutate<KeyResult>('/keys/' + id + '/rotate', 'POST')
