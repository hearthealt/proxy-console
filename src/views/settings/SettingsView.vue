<script setup lang="ts">
import { computed, h, onMounted, ref } from 'vue'
import {
  NButton, NEmpty, NForm, NFormItem, NIcon, NInput,
  NInputNumber, NSwitch, NCheckbox, NPopconfirm, NTag, useMessage, type DataTableColumns,
} from 'naive-ui'
import { Archive, Check, Download, FileImport, Lock, Refresh, Upload, User, X } from '@vicons/tabler'
import AdaptiveDataTable from '@/components/ui/AdaptiveDataTable.vue'
import {
  getBackupSettings, getAccount, saveBackupSettings, exportBackup as createArchive,
  previewBackup, restoreBackup, getBackup, changeAdminPassword, revokeSession,
} from '@/api/settings'
import { download } from '@/utils/file'
import { date, shortDate, number } from '@/utils/format'
import type { BackupSettings, AdminSession as Session, BackupPreview as Preview } from '@/types/settings'

const emit = defineEmits<{ restored: [] }>()
const message = useMessage()
const tab = ref('backups')
const pendingAction = ref('')
const loading = ref(false)

const sections = [
  { id: 'backups', label: '备份', icon: Archive },
  { id: 'restore', label: '导入恢复', icon: FileImport },
  { id: 'account', label: '账号', icon: User },
]

const busy = computed(() => Boolean(pendingAction.value))
const settings = ref<BackupSettings>({ autoBackup: false, intervalHours: 24, retention: 7, passwordSet: false, lastError: null, files: [] })
const autoPassword = ref('')
const exportPassword = ref('')
const importPassword = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const envelope = ref<unknown>(null)
const fileName = ref('')
const fileSize = ref(0)
const preview = ref<Preview | null>(null)
const confirmed = ref(false)
const currentPassword = ref('')
const password = ref('')
const confirmPassword = ref('')
const sessions = ref<Session[]>([])
const previewModels = computed(() => preview.value?.providers.reduce((sum, p) => sum + p.models, 0) || 0)

async function load() {
  loading.value = true
  try {
    const [backup, account] = await Promise.all([getBackupSettings(), getAccount()])
    settings.value = backup
    sessions.value = account.sessions
    if (backup.lastError) message.error(backup.lastError)
  } catch (e) {
    message.error((e as Error).message)
  } finally {
    loading.value = false
  }
}

async function run(name: string, action: () => Promise<void>, success: string) {
  if (busy.value) return
  pendingAction.value = name
  try { await action(); message.success(success) } catch (e) { message.error((e as Error).message) } finally { pendingAction.value = '' }
}

function saveSettings() {
  return run('save', async () => {
    settings.value = await saveBackupSettings({
      autoBackup: settings.value.autoBackup,
      intervalHours: settings.value.intervalHours,
      retention: settings.value.retention,
      password: autoPassword.value || undefined,
    })
    autoPassword.value = ''
  }, '备份设置已保存')
}

function exportBackup() {
  return run('export', async () => {
    const result = await createArchive(exportPassword.value)
    download(JSON.stringify(result), `model-station-${new Date().toISOString().slice(0, 10)}.json`)
    exportPassword.value = ''
  }, '已导出加密备份')
}

function clearImport() {
  envelope.value = null
  fileName.value = ''
  fileSize.value = 0
  preview.value = null
  confirmed.value = false
  importPassword.value = ''
}

async function readFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  clearImport()
  try {
    if (file.size > 16 * 1024 * 1024) throw new Error('备份文件不能超过 16 MB')
    envelope.value = JSON.parse(await file.text())
    fileName.value = file.name
    fileSize.value = file.size
  } catch (e) {
    message.error((e as Error).message)
  } finally {
    if (fileInput.value) fileInput.value.value = ''
  }
}

function showPreview() {
  return run('preview', async () => {
    preview.value = await previewBackup(envelope.value, importPassword.value)
    confirmed.value = false
    importPassword.value = ''
  }, '已读取备份，请核对后恢复')
}

function restore() {
  return run('restore', async () => {
    if (!preview.value || !confirmed.value) return
    await restoreBackup(preview.value.token)
    clearImport()
    emit('restored')
    await load()
  }, '配置已恢复')
}

function changePassword() {
  return run('password', async () => {
    if (password.value !== confirmPassword.value) throw new Error('两次新密码不一致')
    await changeAdminPassword(currentPassword.value, password.value)
    currentPassword.value = ''
    password.value = ''
    confirmPassword.value = ''
    await load()
  }, '密码已修改，其他会话已退出')
}

function revoke(id?: string) {
  return run(id || 'revoke', async () => { await revokeSession(id); await load() }, '会话已撤销')
}

const fileColumns: DataTableColumns<BackupSettings['files'][number]> = [
  { title: '创建时间', key: 'ts', width: 146, render: r => h('span', { title: date(r.ts) }, shortDate(r.ts)) },
  { title: '快照文件', key: 'name', minWidth: 220, ellipsis: { tooltip: true }, render: r => h('code', { class: 'req-id-code' }, r.name) },
  { title: '大小（KB）', key: 'size', width: 104, align: 'right', render: r => number(Math.ceil(r.size / 1024)) },
  {
    title: '操作',
    key: 'actions',
    width: 84,
    fixed: 'right',
    align: 'right',
    render: r => h(
      NButton,
      {
        size: 'small',
        quaternary: true,
        disabled: busy.value,
        loading: pendingAction.value === r.name,
        onClick: () => run(r.name, async () => {
          const data = await getBackup(r.name)
          download(JSON.stringify(data), r.name)
        }, '已下载'),
      },
      { default: () => '下载' },
    ),
  },
]

const sessionColumns: DataTableColumns<Session> = [
  { title: '登录时间', key: 'createdAt', width: 146, render: r => h('span', { title: date(r.createdAt) }, shortDate(r.createdAt)) },
  { title: '客户端 IP', key: 'client', minWidth: 150, ellipsis: { tooltip: true }, render: r => h('code', r.client) },
  { title: '会话到期', key: 'expires', width: 146, render: r => h('span', { title: date(r.expires) }, shortDate(r.expires)) },
  {
    title: '状态',
    key: 'current',
    width: 96,
    render: r => r.current ? h(NTag, { size: 'small', bordered: false, type: 'success' }, { default: () => '当前设备' }) : h('span', { class: 'muted' }, '其他设备'),
  },
  {
    title: '操作',
    key: 'actions',
    width: 84,
    fixed: 'right',
    align: 'right',
    render: r => h(
      NPopconfirm,
      { onPositiveClick: () => revoke(r.id) },
      {
        default: () => '撤销此会话？',
        trigger: () => h(NButton, { size: 'small', quaternary: true, disabled: r.current || busy.value }, { default: () => '撤销' }),
      },
    ),
  },
]

const previewColumns: DataTableColumns<Preview['providers'][number]> = [
  { title: '名称', key: 'name', minWidth: 150 },
  { title: '类型', key: 'type', width: 120 },
  { title: '启用', key: 'enabled', width: 80, render: r => r.enabled ? '是' : '否' },
  { title: '模型数', key: 'models', width: 90, align: 'right' },
]

onMounted(load)
</script>

<template>
  <div class="settings-page">
    <nav class="top-segment-nav settings-navigation" aria-label="设置分类">
      <button
        v-for="section in sections"
        :key="section.id"
        type="button"
        :aria-current="tab === section.id ? 'true' : undefined"
        :aria-controls="`settings-${section.id}`"
        @click="tab = section.id"
      >
        <n-icon :component="section.icon" :size="16" />
        <span>{{ section.label }}</span>
      </button>
    </nav>

    <!-- 1. 自动与手动备份 -->
    <section v-show="tab === 'backups'" id="settings-backups" aria-label="备份配置和记录" class="settings-layout backups-layout">
      <div class="settings-backup-actions">
        <n-form autocomplete="off" :show-feedback="false" label-placement="top" class="table-surface settings-form-block" @submit.prevent="saveSettings">
          <input class="visually-hidden" type="text" name="backup-username" autocomplete="username" value="backup" readonly tabindex="-1" />
          <div class="setting-switch-row">
            <div>
              <strong>定时自动快照</strong>
              <span class="setting-sub">按设定周期加密保存网关配置</span>
            </div>
            <n-switch v-model:value="settings.autoBackup" :disabled="busy || loading" aria-label="自动备份" />
          </div>
          <div class="settings-two-fields">
            <n-form-item label="间隔（小时）">
              <n-input-number v-model:value="settings.intervalHours" :disabled="busy || loading" :min="1" :max="720" :input-props="{ autocomplete: 'off' }" />
            </n-form-item>
            <n-form-item label="保留份数">
              <n-input-number v-model:value="settings.retention" :disabled="busy || loading" :min="1" :max="30" :input-props="{ autocomplete: 'off' }" />
            </n-form-item>
          </div>
          <n-form-item label="自动备份加密密码">
            <n-input
              v-model:value="autoPassword"
              :disabled="busy || loading"
              type="password"
              show-password-on="click"
              :placeholder="settings.passwordSet ? '已设置，留空保留原密码' : '至少 10 位字符'"
              :input-props="{ autocomplete: 'new-password' }"
            />
          </n-form-item>
          <div class="settings-form-actions">
            <span v-if="settings.passwordSet" class="settings-inline-status"><n-icon :component="Check" />密码已就绪</span>
            <n-button type="primary" attr-type="submit" :loading="pendingAction === 'save'" :disabled="busy || loading">保存备份设置</n-button>
          </div>
        </n-form>

        <n-form autocomplete="off" :show-feedback="false" label-placement="top" class="table-surface settings-form-block settings-export-form" @submit.prevent="exportBackup">
          <input class="visually-hidden" type="text" name="export-username" autocomplete="username" value="backup" readonly tabindex="-1" />
          <div class="setting-block-head"><strong>立即加密导出</strong></div>
          <n-form-item label="导出密码" required>
            <n-input v-model:value="exportPassword" :disabled="busy" type="password" show-password-on="click" placeholder="至少 10 位字符" :input-props="{ autocomplete: 'new-password' }" />
          </n-form-item>
          <p class="settings-note">包含渠道凭据与当前周期配额进度，不含请求日志与管理员密码。</p>
          <div class="settings-form-actions">
            <n-button block secondary type="primary" :loading="pendingAction === 'export'" :disabled="busy || exportPassword.length < 10" attr-type="submit">
              <template #icon><n-icon :component="Download" /></template>加密导出 JSON
            </n-button>
          </div>
        </n-form>
      </div>

      <div class="table-surface settings-table-surface">
        <div class="settings-table-toolbar">
          <strong>本地自动快照记录（{{ settings.files.length }}）</strong>
          <n-button quaternary size="small" :disabled="busy" :loading="loading" aria-label="刷新备份" title="刷新备份列表" @click="load">
            <template #icon><n-icon :component="Refresh" /></template>
          </n-button>
        </div>
        <AdaptiveDataTable
          class="backup-files-table"
          :columns="fileColumns"
          :data="settings.files"
          :loading="loading"
          :bordered="false"
          size="small"
          :row-key="(file: BackupSettings['files'][number]) => file.name"
          :pagination="settings.files.length > 10 ? { pageSize: 10 } : false"
        >
          <template #empty><n-empty size="small" description="暂无自动快照记录" /></template>
        </AdaptiveDataTable>
      </div>
    </section>

    <!-- 2. 导入恢复 -->
    <section v-show="tab === 'restore'" id="settings-restore" aria-label="备份恢复" class="settings-layout">
      <n-form autocomplete="off" :show-feedback="false" label-placement="top" class="table-surface settings-import-form" @submit.prevent="showPreview">
        <input class="visually-hidden" type="text" name="import-username" autocomplete="username" value="backup" readonly tabindex="-1" />
        <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="readFile" />
        <div class="setting-block-head"><strong>读取加密备份文件</strong></div>
        <button type="button" class="backup-file-picker" :class="{ 'has-file': fileName }" :disabled="busy" @click="fileInput?.click()">
          <n-icon :component="fileName ? FileImport : Upload" :size="24" />
          <span class="backup-file-name">{{ fileName || '点击选择备份 JSON 文件' }}</span>
          <span class="backup-file-size">{{ fileName ? `${number(Math.ceil(fileSize / 1024))} KB` : '最大支持 16 MB' }}</span>
        </button>
        <n-button v-if="fileName" quaternary size="small" :disabled="busy" class="clear-import" @click="clearImport">
          <template #icon><n-icon :component="X" /></template>移除已选文件
        </n-button>
        <n-form-item label="解密密码" required>
          <n-input v-model:value="importPassword" :disabled="busy" type="password" show-password-on="click" placeholder="输入导出时设置的密码（至少 10 位）" :input-props="{ autocomplete: 'new-password' }" />
        </n-form-item>
        <div class="settings-form-actions">
          <n-button block type="primary" attr-type="submit" :loading="pendingAction === 'preview'" :disabled="busy || !envelope || importPassword.length < 10">
            解密并预览内容
          </n-button>
        </div>
      </n-form>

      <div class="table-surface settings-preview-surface">
        <template v-if="preview">
          <div class="settings-table-toolbar">
            <div class="preview-counts">
              <strong>{{ preview.providers.length }} 个渠道</strong>
              <span>{{ previewModels }} 个模型</span>
              <span>{{ preview.keys }} 个密钥</span>
            </div>
            <n-tag size="small" :bordered="false" type="success">解密通过</n-tag>
          </div>
          <AdaptiveDataTable :columns="previewColumns" :data="preview.providers" :bordered="false" size="small" :pagination="preview.providers.length > 10 ? { pageSize: 10 } : false" />
          <div class="settings-restore-footer">
            <n-checkbox v-model:checked="confirmed" :disabled="busy">确认用此备份替换现有渠道与密钥</n-checkbox>
            <n-popconfirm @positive-click="restore">
              <template #trigger>
                <n-button type="error" :loading="pendingAction === 'restore'" :disabled="!confirmed || busy">恢复配置</n-button>
              </template>
              恢复前将自动生成安全快照，已有密钥的已用额度保留较大值。
            </n-popconfirm>
          </div>
        </template>
        <n-empty v-else size="small" description="在左侧选择备份文件并解密后，将在此展示渠道清单预览" class="settings-preview-empty">
          <template #icon><n-icon :component="FileImport" /></template>
        </n-empty>
      </div>
    </section>

    <!-- 3. 账号与安全会话 -->
    <section v-show="tab === 'account'" id="settings-account" aria-label="密码和会话" class="settings-layout">
      <n-form autocomplete="on" class="table-surface settings-account-form" :show-feedback="false" label-placement="top" @submit.prevent="changePassword">
        <input class="visually-hidden" type="text" autocomplete="username" name="username" value="admin" readonly tabindex="-1" />
        <div class="setting-block-head"><strong>修改管理员密码</strong></div>
        <n-form-item label="当前密码" required>
          <n-input v-model:value="currentPassword" :disabled="busy" type="password" show-password-on="click" placeholder="输入当前管理密码" :input-props="{ autocomplete: 'current-password' }" />
        </n-form-item>
        <n-form-item label="新密码" required>
          <n-input v-model:value="password" :disabled="busy" type="password" show-password-on="click" placeholder="至少 10 位字符" :input-props="{ autocomplete: 'new-password' }" />
        </n-form-item>
        <n-form-item label="确认新密码" required>
          <n-input v-model:value="confirmPassword" :disabled="busy" type="password" show-password-on="click" placeholder="再次输入新密码" :input-props="{ autocomplete: 'new-password' }" />
        </n-form-item>
        <div class="settings-form-actions">
          <n-button block type="primary" :loading="pendingAction === 'password'" :disabled="busy || !currentPassword || password.length < 10 || password !== confirmPassword" attr-type="submit">
            <template #icon><n-icon :component="Lock" /></template>更新管理密码
          </n-button>
        </div>
      </n-form>

      <div class="table-surface settings-table-surface">
        <div class="settings-table-toolbar">
          <strong>活跃管理会话（{{ sessions.length }}）</strong>
          <div class="settings-toolbar-actions">
            <n-button quaternary size="small" :disabled="busy" :loading="loading" aria-label="刷新会话" title="刷新会话列表" @click="load">
              <template #icon><n-icon :component="Refresh" /></template>
            </n-button>
            <n-popconfirm @positive-click="revoke()">
              <template #trigger>
                <n-button size="small" secondary :loading="pendingAction === 'revoke'" :disabled="busy || !sessions.some(session => !session.current)">
                  退出其他设备
                </n-button>
              </template>
              撤销除当前浏览器外的所有登录会话？
            </n-popconfirm>
          </div>
        </div>
        <AdaptiveDataTable
          :columns="sessionColumns"
          :data="sessions"
          :loading="loading"
          :bordered="false"
          size="small"
          :row-key="(session: Session) => session.id"
          :pagination="sessions.length > 10 ? { pageSize: 10 } : false"
        />
      </div>
    </section>
  </div>
</template>
