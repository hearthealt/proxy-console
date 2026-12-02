import { api, mutate } from './client'
import type { AdminSession, BackupPreview, BackupSettings } from '@/types/settings'

export const getBackupSettings = () => api<BackupSettings>('/backups')
export const getAccount = () => api<{ sessions: AdminSession[] }>('/account')
export const saveBackupSettings = (body: Pick<BackupSettings, 'autoBackup' | 'intervalHours' | 'retention'> & { password?: string }) => mutate<BackupSettings>('/backups/settings', 'POST', body)
export const exportBackup = (password: string) => mutate('/backups/export', 'POST', { password })
export const previewBackup = (envelope: unknown, password: string) => mutate<BackupPreview>('/backups/preview', 'POST', { envelope, password })
export const restoreBackup = (token: string) => mutate('/backups/restore', 'POST', { token })
export const getBackup = (name: string) => api('/backups/' + encodeURIComponent(name))
export const changeAdminPassword = (currentPassword: string, password: string) => mutate('/account/password', 'POST', { currentPassword, password })
export const revokeSession = (id?: string) => mutate('/account/revoke', 'POST', { id })
