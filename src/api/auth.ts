import { api, mutate } from './client'

export interface SessionState { initialized: boolean; authenticated: boolean; canSetup: boolean }
export const getSession = () => api<SessionState>('/session')
export const signIn = (password: string, initialized: boolean) => mutate(initialized ? '/login' : '/setup', 'POST', { password })
export const signOut = () => mutate('/logout', 'POST')
