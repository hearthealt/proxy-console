<script setup lang="ts">
import { computed, h, onMounted, ref } from 'vue'
import { NButton, NDataTable, NEmpty, NForm, NFormItem, NIcon, NInput, NInputNumber, NSwitch, NCheckbox, NPopconfirm, NTag, useMessage, type DataTableColumns } from 'naive-ui'
import { Archive, Check, Download, FileImport, Lock, Refresh, Upload, User, X } from '@vicons/tabler'
import { getBackupSettings, getAccount, saveBackupSettings, exportBackup as createArchive, previewBackup, restoreBackup, getBackup, changeAdminPassword, revokeSession } from '@/api/settings'
import { download } from '@/utils/file'
import { date, number } from '@/utils/format'

import type { BackupSettings, AdminSession as Session, BackupPreview as Preview } from '@/types/settings'
const emit = defineEmits<{ restored: [] }>(), message = useMessage(), tab = ref('backups'), pendingAction = ref(''), loading = ref(false)
const sections = [
  { id: 'backups', label: '备份', icon: Archive },
  { id: 'restore', label: '导入恢复', icon: FileImport },
  { id: 'account', label: '账号', icon: User },
]
const busy = computed(() => Boolean(pendingAction.value))
const settings = ref<BackupSettings>({ autoBackup: false, intervalHours: 24, retention: 7, passwordSet: false, lastError: null, files: [] })
const autoPassword = ref(''), exportPassword = ref(''), importPassword = ref(''), fileInput = ref<HTMLInputElement | null>(null), envelope = ref<unknown>(null), fileName = ref(''), fileSize = ref(0), preview = ref<Preview | null>(null), confirmed = ref(false)
const currentPassword = ref(''), password = ref(''), confirmPassword = ref(''), sessions = ref<Session[]>([])
const previewModels = computed(() => preview.value?.providers.reduce((sum, p) => sum + p.models, 0) || 0)
async function load() {
  loading.value = true
  try { const [backup, account] = await Promise.all([getBackupSettings(), getAccount()]); settings.value = backup; sessions.value = account.sessions; if (backup.lastError) message.error(backup.lastError) }
  catch (e) { message.error((e as Error).message) }
  finally { loading.value = false }
}
async function run(name: string, action: () => Promise<void>, success: string) {
  if (busy.value) return
  pendingAction.value = name
  try { await action(); message.success(success) } catch (e) { message.error((e as Error).message) } finally { pendingAction.value = '' }
}
function saveSettings() { return run('save', async () => { settings.value = await saveBackupSettings({ autoBackup: settings.value.autoBackup, intervalHours: settings.value.intervalHours, retention: settings.value.retention, password: autoPassword.value || undefined }); autoPassword.value = '' }, '备份设置已保存') }
function exportBackup() { return run('export', async () => { const result = await createArchive(exportPassword.value); download(JSON.stringify(result), `model-station-${new Date().toISOString().slice(0, 10)}.json`); exportPassword.value = '' }, '已导出加密备份') }
function clearImport() { envelope.value = null; fileName.value = ''; fileSize.value = 0; preview.value = null; confirmed.value = false; importPassword.value = '' }
async function readFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  clearImport()
  try { if (file.size > 16 * 1024 * 1024) throw new Error('备份文件不能超过 16 MB'); envelope.value = JSON.parse(await file.text()); fileName.value = file.name; fileSize.value = file.size }
  catch (e) { message.error((e as Error).message) }
  finally { if (fileInput.value) fileInput.value.value = '' }
}
function showPreview() { return run('preview', async () => { preview.value = await previewBackup(envelope.value, importPassword.value); confirmed.value = false; importPassword.value = '' }, '已读取备份，请核对后恢复') }
function restore() { return run('restore', async () => { if (!preview.value || !confirmed.value) return; await restoreBackup(preview.value.token); clearImport(); emit('restored'); await load() }, '配置已恢复') }
function changePassword() { return run('password', async () => { if (password.value !== confirmPassword.value) throw new Error('两次新密码不一致'); await changeAdminPassword(currentPassword.value, password.value); currentPassword.value = ''; password.value = ''; confirmPassword.value = ''; await load() }, '密码已修改，其他会话已退出') }
function revoke(id?: string) { return run(id || 'revoke', async () => { await revokeSession(id); await load() }, '会话已撤销') }
const fileColumns: DataTableColumns<BackupSettings['files'][number]> = [
  { title: '时间', key: 'ts', width: 180, render: r => date(r.ts) },
  { title: '文件', key: 'name', minWidth: 240, ellipsis: { tooltip: true } },
  { title: '大小（KB）', key: 'size', width: 120, render: r => number(Math.ceil(r.size / 1024)) },
  { title: '操作', key: 'actions', width: 85, fixed: 'right', align: 'right', render: r => h(NButton, { size: 'small', quaternary: true, disabled: busy.value, loading: pendingAction.value === r.name, onClick: () => run(r.name, async () => { const data = await getBackup(r.name); download(JSON.stringify(data), r.name) }, '已下载') }, { default: () => '下载' }) },
]
const sessionColumns: DataTableColumns<Session> = [
  { title: '登录时间', key: 'createdAt', width: 180, render: r => date(r.createdAt) },
  { title: '客户端 IP', key: 'client', minWidth: 150 },
  { title: '到期', key: 'expires', width: 180, render: r => date(r.expires) },
  { title: '当前会话', key: 'current', width: 100, render: r => r.current ? h(NTag, { size: 'small', bordered: false, type: 'success' }, { default: () => '当前' }) : '—' },
  { title: '操作', key: 'actions', width: 85, fixed: 'right', render: r => h(NPopconfirm, { onPositiveClick: () => revoke(r.id) }, { default: () => '撤销此会话？', trigger: () => h(NButton, { size: 'small', quaternary: true, disabled: r.current || busy.value }, { default: () => '撤销' }) }) },
]
const previewColumns: DataTableColumns<Preview['providers'][number]> = [
  { title: '名称', key: 'name', minWidth: 150 }, { title: '类型', key: 'type', width: 120 }, { title: '启用', key: 'enabled', width: 80, render: r => r.enabled ? '是' : '否' }, { title: '模型数', key: 'models', width: 90 },
]
onMounted(load)
</script>

<template>
  <div class="settings-page">
    <nav class="local-nav settings-navigation" aria-label="设置分类">
      <button v-for="section in sections" :key="section.id" type="button" :aria-current="tab === section.id ? 'true' : undefined" :aria-controls="`settings-${section.id}`" @click="tab = section.id">
        <n-icon :component="section.icon" :size="17" />{{ section.label }}
      </button>
    </nav>
    <section id="settings-backups" aria-label="备份配置和记录" v-show="tab === 'backups'" class="settings-layout backups-layout">
      <div class="settings-backup-actions">
        <n-form autocomplete="off" :show-feedback="false" label-placement="top" class="settings-form-surface settings-form-block" @submit.prevent="saveSettings">
          <input class="visually-hidden" type="text" name="backup-username" autocomplete="username" value="backup" readonly tabindex="-1" />
          <div class="setting-switch-row"><span>自动备份</span><n-switch v-model:value="settings.autoBackup" :disabled="busy || loading" aria-label="自动备份" /></div>
          <div class="settings-two-fields">
            <n-form-item label="间隔（小时）"><n-input-number v-model:value="settings.intervalHours" :disabled="busy || loading" :min="1" :max="720" :input-props="{ autocomplete: 'off' }" /></n-form-item>
            <n-form-item label="保留份数"><n-input-number v-model:value="settings.retention" :disabled="busy || loading" :min="1" :max="30" :input-props="{ autocomplete: 'off' }" /></n-form-item>
          </div>
          <n-form-item label="自动备份密码"><n-input v-model:value="autoPassword" :disabled="busy || loading" type="password" show-password-on="click" :placeholder="settings.passwordSet ? '已设置，留空保留' : '至少 10 位'" :input-props="{ autocomplete: 'new-password' }" /></n-form-item>
          <div class="settings-form-actions"><span v-if="settings.passwordSet" class="settings-inline-status"><n-icon :component="Check" />密码已设置</span><n-button type="primary" attr-type="submit" :loading="pendingAction === 'save'" :disabled="busy || loading">保存备份设置</n-button></div>
        </n-form>
        <n-form autocomplete="off" :show-feedback="false" label-placement="top" class="settings-form-surface settings-form-block settings-export-form" @submit.prevent="exportBackup">
          <input class="visually-hidden" type="text" name="export-username" autocomplete="username" value="backup" readonly tabindex="-1" />
          <n-form-item label="导出密码" required><n-input v-model:value="exportPassword" :disabled="busy" type="password" show-password-on="click" placeholder="至少 10 位" :input-props="{ autocomplete: 'new-password' }" /></n-form-item>
          <p class="settings-note">含凭据和配额，不含请求历史与管理密码。</p>
          <div class="settings-form-actions"><n-button block secondary :loading="pendingAction === 'export'" :disabled="busy || exportPassword.length < 10" attr-type="submit"><template #icon><n-icon :component="Download" /></template>加密导出</n-button></div>
        </n-form>
      </div>
      <div class="table-surface settings-table-surface">
        <div class="settings-table-toolbar"><span>{{ settings.files.length }} 份备份</span><n-button quaternary size="small" :disabled="busy" :loading="loading" aria-label="刷新备份" title="刷新备份" @click="load"><template #icon><n-icon :component="Refresh" /></template></n-button></div>
        <n-data-table :columns="fileColumns" :data="settings.files" :loading="loading" :bordered="false" :scroll-x="625" size="small" :row-key="(file: BackupSettings['files'][number]) => file.name" :pagination="settings.files.length > 10 ? { pageSize: 10 } : false"><template #empty><n-empty size="small" description="暂无备份" /></template></n-data-table>
      </div>
    </section>
    <section id="settings-restore" aria-label="备份恢复" v-show="tab === 'restore'" class="settings-layout">
      <n-form autocomplete="off" :show-feedback="false" label-placement="top" class="settings-form-surface settings-import-form" @submit.prevent="showPreview">
        <input class="visually-hidden" type="text" name="import-username" autocomplete="username" value="backup" readonly tabindex="-1" />
        <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="readFile" />
        <button type="button" class="backup-file-picker" :class="{ 'has-file': fileName }" :disabled="busy" @click="fileInput?.click()"><n-icon :component="fileName ? FileImport : Upload" :size="24" /><span class="backup-file-name">{{ fileName || '选择备份文件' }}</span><span class="backup-file-size">{{ fileName ? `${number(Math.ceil(fileSize / 1024))} KB` : 'JSON · 最大 16 MB' }}</span></button>
        <n-button v-if="fileName" quaternary size="small" :disabled="busy" class="clear-import" @click="clearImport"><template #icon><n-icon :component="X" /></template>移除文件</n-button>
          <n-form-item label="备份密码" required><n-input v-model:value="importPassword" :disabled="busy" type="password" show-password-on="click" placeholder="输入导出时设置的密码（至少 10 位）" :input-props="{ autocomplete: 'new-password' }" /></n-form-item>
          <div class="settings-form-actions"><n-button block type="primary" attr-type="submit" :loading="pendingAction === 'preview'" :disabled="busy || !envelope || importPassword.length < 10">预览备份</n-button></div>
        </n-form>
      <div class="table-surface settings-preview-surface">
        <template v-if="preview">
          <div class="settings-table-toolbar"><div class="preview-counts"><span>{{ preview.providers.length }} 个渠道</span><span>{{ previewModels }} 个模型</span><span>{{ preview.keys }} 个密钥</span></div><n-tag size="small" :bordered="false" type="success">已解密</n-tag></div>
          <n-data-table :columns="previewColumns" :data="preview.providers" :bordered="false" size="small" :scroll-x="440" :pagination="preview.providers.length > 10 ? { pageSize: 10 } : false" />
          <div class="settings-restore-footer"><n-checkbox v-model:checked="confirmed" :disabled="busy">替换现有渠道与密钥</n-checkbox><n-popconfirm @positive-click="restore"><template #trigger><n-button type="error" :loading="pendingAction === 'restore'" :disabled="!confirmed || busy">恢复配置</n-button></template>恢复前自动创建加密快照，已用额度保留较大值。</n-popconfirm></div>
        </template>
        <n-empty v-else size="small" description="选择文件并预览" class="settings-preview-empty"><template #icon><n-icon :component="FileImport" /></template></n-empty>
      </div>
    </section>
    <section id="settings-account" aria-label="密码和会话" v-show="tab === 'account'" class="settings-layout">
        <n-form autocomplete="on" class="settings-form-surface settings-account-form" :show-feedback="false" label-placement="top" @submit.prevent="changePassword"><input class="visually-hidden" type="text" autocomplete="username" name="username" value="admin" readonly tabindex="-1" />
          <n-form-item label="当前密码" required><n-input v-model:value="currentPassword" :disabled="busy" type="password" show-password-on="click" placeholder="输入当前管理密码" :input-props="{ autocomplete: 'current-password' }" /></n-form-item>
          <n-form-item label="新密码" required><n-input v-model:value="password" :disabled="busy" type="password" show-password-on="click" placeholder="至少 10 位" :input-props="{ autocomplete: 'new-password' }" /></n-form-item>
          <n-form-item label="确认新密码" required><n-input v-model:value="confirmPassword" :disabled="busy" type="password" placeholder="再次输入新密码" :input-props="{ autocomplete: 'new-password' }" /></n-form-item>
        <div class="settings-form-actions"><n-button block type="primary" :loading="pendingAction === 'password'" :disabled="busy || !currentPassword || password.length < 10 || password !== confirmPassword" attr-type="submit"><template #icon><n-icon :component="Lock" /></template>修改密码</n-button></div>
      </n-form>
      <div class="table-surface settings-table-surface">
        <div class="settings-table-toolbar"><span>{{ sessions.length }} 个会话</span><div class="settings-toolbar-actions"><n-button quaternary size="small" :disabled="busy" :loading="loading" aria-label="刷新会话" title="刷新会话" @click="load"><template #icon><n-icon :component="Refresh" /></template></n-button><n-popconfirm @positive-click="revoke()"><template #trigger><n-button size="small" :loading="pendingAction === 'revoke'" :disabled="busy || !sessions.some(session => !session.current)">退出其他会话</n-button></template>撤销其他登录会话？</n-popconfirm></div></div>
        <n-data-table :columns="sessionColumns" :data="sessions" :loading="loading" :bordered="false" :scroll-x="695" size="small" :row-key="(session: Session) => session.id" :pagination="sessions.length > 10 ? { pageSize: 10 } : false" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.settings-page { min-width: 0; display: grid; grid-template-columns: var(--local-nav-width) minmax(0, 1fr); align-items: start; gap: 16px; }
.settings-layout { grid-column: 2; grid-row: 1; display: grid; grid-template-columns: minmax(244px, 296px) minmax(0, 1fr); gap: 16px; align-items: start; min-width: 0; }
.settings-form-surface { min-width: 0; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg); overflow: hidden; }
.settings-form-block, .settings-import-form, .settings-account-form { padding: 16px; }
.setting-switch-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; color: var(--text-strong); font-weight: 600; }
.settings-two-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.settings-form-surface :deep(.n-input-number) { width: 100%; }
.settings-form-surface :deep(.n-form-item) { margin-bottom: 14px; }
.settings-form-actions { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-top: 4px; }
.settings-inline-status { display: flex; align-items: center; gap: 4px; margin-right: auto; color: var(--accent); font-size: 12px; }
.settings-note { color: var(--muted); font-size: 12px; line-height: 1.7; margin: 0 0 12px; }
.settings-table-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; padding: 8px 16px; border-bottom: 1px solid var(--border-subtle); background: var(--surface-alt); font-size: 12px; color: var(--muted); }
.settings-toolbar-actions { display: flex; align-items: center; gap: 6px; }
.backup-file-picker { display: grid; justify-items: center; gap: 8px; width: 100%; padding: 20px 16px; margin-bottom: 16px; background: var(--surface-alt); border: 1px dashed #cbd5e1; border-radius: 8px; color: var(--accent); transition: border-color .15s ease, background-color .15s ease; }
.backup-file-picker:hover { border-color: var(--accent); background: var(--accent-soft); }
.backup-file-picker.has-file { border-style: solid; }
.backup-file-name { max-width: 100%; overflow-wrap: anywhere; line-height: 1.6; color: var(--text-strong); }
.backup-file-size { color: var(--muted); font-size: 11px; }
.clear-import { margin: -8px 0 12px; }
.settings-preview-surface { min-height: 152px; }
.settings-preview-empty { margin: 48px 16px; }
.preview-counts { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.settings-restore-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; border-top: 1px solid var(--border); padding: 14px 16px; }
.backups-layout { grid-template-columns: minmax(244px, 296px) minmax(0, 1fr); }
.settings-backup-actions { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-items: start; }
.settings-export-form { display: grid; align-content: start; }
@media (max-width: 1160px) {
  .backups-layout { grid-template-columns: minmax(0, 1fr); }
  .settings-backup-actions { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 900px) {
  .settings-page { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .settings-layout { grid-column: 1; grid-row: 2; }
}
@media (max-width: 720px) {
  .settings-layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
}
@media (max-width: 520px) {
  .settings-page { gap: 12px; }
  .settings-backup-actions { grid-template-columns: minmax(0, 1fr); }
  .settings-table-toolbar { padding: 10px 12px; }
  .settings-restore-footer { padding: 12px; }
}
</style>
