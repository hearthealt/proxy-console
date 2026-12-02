export interface BackupFile { name: string; size: number; ts: number }
export interface BackupSettings {
  autoBackup: boolean; intervalHours: number; retention: number; passwordSet: boolean
  lastError: string | null; files: BackupFile[]
}
export interface AdminSession { id: string; createdAt: number; expires: number; client: string; current: boolean }
export interface BackupPreview {
  token: string; providers: { name: string; type: string; enabled: boolean; models: number }[]
  keys: number; expiresAt: number
}
