<script setup lang="ts">
import { computed, nextTick, ref, watch, type Component } from 'vue'
import { NModal, NIcon, useMessage } from 'naive-ui'
import {
  Search, Plus, Key, Refresh, Copy, ArrowsShuffle, PlugConnected,
  Box, ArrowRight, CornerDownLeft,
} from '@vicons/tabler'
import { consoleRoutes, channelGuideHref } from '@/router'
import { channelGuides } from '@/views/docs/channel-guides'
import { copy } from '@/utils/clipboard'
import type { ApiKey, Provider, ProviderType } from '@/types'

const props = defineProps<{
  show: boolean
  providers: Provider[]
  keys: ApiKey[]
  baseUrl: string
}>()

const emit = defineEmits<{
  'update:show': [boolean]
  navigate: [string]
  'edit-provider': [Provider | null]
  'edit-key': [ApiKey | null]
  refresh: []
}>()

interface PaletteItem {
  id: string
  group: string
  title: string
  subtitle?: string
  badge?: string
  icon: Component
  keywords: string
  run: () => void
}

const message = useMessage()
const query = ref('')
const activeIndex = ref(0)
const inputEl = ref<HTMLInputElement | null>(null)
const listEl = ref<HTMLElement | null>(null)

function close() {
  emit('update:show', false)
}

async function copyEndpoint(url: string, label: string) {
  try {
    await copy(url)
    message.success(`已复制${label}`)
    close()
  } catch (e) {
    message.error((e as Error).message)
  }
}

const allItems = computed<PaletteItem[]>(() => {
  const items: PaletteItem[] = [
    {
      id: 'act-add-provider',
      group: '快捷操作',
      title: '添加新渠道',
      subtitle: '配置新的上游模型服务商与凭据',
      icon: Plus,
      keywords: 'add create provider channel 添加 新建 渠道',
      run: () => { close(); emit('edit-provider', null) },
    },
    {
      id: 'act-add-key',
      group: '快捷操作',
      title: '生成 API Key',
      subtitle: '创建客户端调用密钥与流量配额',
      icon: Key,
      keywords: 'add create api key token 生成 新建 密钥',
      run: () => { close(); if (props.providers.length) emit('edit-key', null); else emit('navigate', 'providers') },
    },
    {
      id: 'act-copy-base',
      group: '快捷操作',
      title: '复制网关统一入口 Base URL',
      subtitle: props.baseUrl,
      badge: '复制',
      icon: Copy,
      keywords: 'copy base url endpoint 复制 网关 入口 地址 v1',
      run: () => { void copyEndpoint(props.baseUrl, ' Base URL') },
    },
    {
      id: 'act-refresh',
      group: '快捷操作',
      title: '立即刷新控制台数据',
      subtitle: '重新同步渠道、密钥与当前视图指标',
      icon: Refresh,
      keywords: 'refresh reload 刷新 同步',
      run: () => { close(); emit('refresh') },
    },
  ]

  for (const route of consoleRoutes) {
    items.push({
      id: 'nav-' + route.id,
      group: '页面导航',
      title: route.id === 'providers' ? '渠道管理' : route.label,
      subtitle: '#' + route.id,
      icon: route.icon,
      keywords: `${route.label} ${route.id} 跳转 页面`,
      run: () => { close(); emit('navigate', route.id) },
    })
  }

  for (const type of Object.keys(channelGuides) as ProviderType[]) {
    const guide = channelGuides[type]
    items.push({
      id: 'guide-' + type,
      group: '接入指南',
      title: `${guide.label} 凭据与模型指南`,
      subtitle: channelGuideHref(type),
      icon: PlugConnected,
      keywords: `${guide.label} ${type} guide 接入 指南 凭据`,
      run: () => {
        close()
        window.location.hash = channelGuideHref(type).slice(1)
      },
    })
  }

  for (const p of props.providers) {
    const path = `/p/${p.slug || p.id}/v1`
    items.push({
      id: 'prov-' + p.id,
      group: '已配置渠道',
      title: p.name,
      subtitle: `${path} · ${p.models.length} 个模型`,
      badge: p.enabled ? '已启用' : '已停用',
      icon: ArrowsShuffle,
      keywords: `${p.name} ${p.slug} ${p.type} ${p.models.map(m => m.id).join(' ')} 渠道 编辑`,
      run: () => { close(); emit('edit-provider', p) },
    })
  }

  const q = query.value.trim().toLowerCase()
  if (q) {
    const modelMap = new Map<string, Provider[]>()
    for (const p of props.providers) {
      for (const m of p.models) {
        if (m.id.toLowerCase().includes(q) || m.upstream.toLowerCase().includes(q)) {
          const list = modelMap.get(m.id) || []
          list.push(p)
          modelMap.set(m.id, list)
        }
      }
    }
    for (const [modelId, owners] of [...modelMap.entries()].slice(0, 8)) {
      items.push({
        id: 'model-' + modelId,
        group: '模型路由检索',
        title: modelId,
        subtitle: `归属渠道：${owners.map(o => o.name).join('、')}`,
        badge: `${owners.filter(o => o.enabled).length} 可用`,
        icon: Box,
        keywords: modelId,
        run: () => { close(); emit('edit-provider', owners[0] ?? null) },
      })
    }
  }

  return items
})

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return allItems.value.filter(item => item.group === '快捷操作' || item.group === '页面导航')
  const terms = q.split(/\s+/)
  return allItems.value.filter(item => {
    const hay = `${item.title} ${item.subtitle || ''} ${item.keywords}`.toLowerCase()
    return terms.every(t => hay.includes(t))
  }).slice(0, 24)
})

const grouped = computed(() => {
  const groups: { name: string; entries: { item: PaletteItem; index: number }[] }[] = []
  filtered.value.forEach((item, index) => {
    let g = groups.find(x => x.name === item.group)
    if (!g) { g = { name: item.group, entries: [] }; groups.push(g) }
    g.entries.push({ item, index })
  })
  return groups
})

watch(() => props.show, async open => {
  if (!open) return
  query.value = ''
  activeIndex.value = 0
  await nextTick()
  inputEl.value?.focus()
}, { immediate: true })

watch(query, () => { activeIndex.value = 0 })

function scrollActiveIntoView() {
  void nextTick(() => {
    const el = listEl.value?.querySelector<HTMLElement>(`[data-idx="${activeIndex.value}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  })
}

function onKeydown(event: KeyboardEvent) {
  const len = filtered.value.length
  if (!len) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value + 1) % len
    scrollActiveIntoView()
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value - 1 + len) % len
    scrollActiveIntoView()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    filtered.value[activeIndex.value]?.run()
  }
}
</script>

<template>
  <n-modal :show="show" :auto-focus="false" @update:show="emit('update:show', $event)">
    <div class="cmd-palette" role="dialog" aria-label="快捷指令面板" @keydown="onKeydown">
      <div class="cmd-search-bar">
        <n-icon :component="Search" :size="18" class="cmd-search-icon" />
        <input
          ref="inputEl"
          v-model="query"
          type="text"
          class="cmd-input"
          autocomplete="off"
          spellcheck="false"
          placeholder="跳转页面、搜索渠道或模型 ID、执行快捷指令…"
          aria-label="搜索快捷指令"
        />
        <kbd class="cmd-kbd" @click="close">ESC</kbd>
      </div>

      <div ref="listEl" class="cmd-results" role="listbox">
        <template v-if="grouped.length">
          <div v-for="group in grouped" :key="group.name" class="cmd-group">
            <div class="cmd-group-label">{{ group.name }}</div>
            <button
              v-for="entry in group.entries"
              :key="entry.item.id"
              type="button"
              role="option"
              :data-idx="entry.index"
              :aria-selected="activeIndex === entry.index"
              :class="['cmd-item', { active: activeIndex === entry.index }]"
              @mouseenter="activeIndex = entry.index"
              @click="entry.item.run()"
            >
              <span class="cmd-item-icon"><n-icon :component="entry.item.icon" :size="16" /></span>
              <span class="cmd-item-body">
                <span class="cmd-item-title">{{ entry.item.title }}</span>
                <span v-if="entry.item.subtitle" class="cmd-item-sub">{{ entry.item.subtitle }}</span>
              </span>
              <span v-if="entry.item.badge" class="cmd-item-badge">{{ entry.item.badge }}</span>
              <n-icon :component="activeIndex === entry.index ? CornerDownLeft : ArrowRight" :size="14" class="cmd-item-arrow" />
            </button>
          </div>
        </template>
        <div v-else class="cmd-empty">未找到匹配「{{ query }}」的页面、渠道或模型</div>
      </div>

      <footer class="cmd-footer">
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>↵</kbd> 执行</span>
        <span><kbd>ESC</kbd> 关闭</span>
      </footer>
    </div>
  </n-modal>
</template>
