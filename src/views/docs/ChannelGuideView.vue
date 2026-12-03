<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NIcon } from 'naive-ui'
import { ArrowUpRight, PlugConnected } from '@vicons/tabler'
import DataWorkspace from '@/components/ui/DataWorkspace.vue'
import { channelGuideHref } from '@/router'
import type { Bootstrap, ProviderType } from '@/types'
import { channelGuides, guideProvider } from './channel-guides'

const props = defineProps<{ providerType?: string; types: Bootstrap['types'] }>()
const emit = defineEmits<{ navigate: [string] }>()

const types = Object.keys(channelGuides) as ProviderType[]
const selected = computed(() => guideProvider(props.providerType))
const guide = computed(() => channelGuides[selected.value])
const defaults = computed(() => props.types.find(item => item.type === selected.value)?.defaults.models ?? [])
</script>

<template>
  <div class="channel-guide">
    <nav class="top-segment-nav channel-guide-tabs" aria-label="选择渠道类型">
      <a
        v-for="type in types"
        :key="type"
        :href="channelGuideHref(type)"
        :aria-current="selected === type ? 'page' : undefined"
      >
        {{ channelGuides[type].label }}
      </a>
    </nav>

    <DataWorkspace aria-label="接入步骤">
      <div class="guide-columns">
        <section aria-labelledby="guide-credential-title">
          <div class="guide-pane-head">
            <n-icon :component="PlugConnected" :size="18" class="guide-pane-icon" />
            <h2 id="guide-credential-title">怎么获取凭据</h2>
          </div>
          <p v-if="guide.credentialNotice" class="guide-access-note">{{ guide.credentialNotice }}</p>

          <div v-for="flow in guide.credentialFlows" :key="flow.links[0]?.href" class="guide-flow">
            <h3 v-if="flow.title">{{ flow.title }}</h3>
            <div class="guide-links">
              <n-button
                v-for="link in flow.links"
                :key="link.href"
                tag="a"
                :href="link.href"
                target="_blank"
                rel="noopener noreferrer"
                size="small"
                secondary
                type="primary"
              >
                {{ link.label }}
                <template #icon><n-icon :component="ArrowUpRight" /></template>
              </n-button>
            </div>
            <ol class="guide-steps">
              <li v-for="step in flow.steps" :key="step">{{ step }}</li>
            </ol>
          </div>

          <h3 class="guide-field-title">拿到后填哪里</h3>
          <dl class="guide-fields">
            <div v-for="field in guide.fields" :key="field.name">
              <dt>
                {{ field.name }}
                <span :class="{ required: field.required }">{{ field.required ? '启用必填' : '选填' }}</span>
              </dt>
              <dd>{{ field.description }}</dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby="guide-model-title">
          <h2 id="guide-model-title">怎么获取模型 ID</h2>
          <div v-if="guide.modelLinks?.length" class="guide-links">
            <n-button
              v-for="link in guide.modelLinks"
              :key="link.href"
              tag="a"
              :href="link.href"
              target="_blank"
              rel="noopener noreferrer"
              size="small"
              secondary
              type="primary"
            >
              {{ link.label }}
              <template #icon><n-icon :component="ArrowUpRight" /></template>
            </n-button>
          </div>
          <ul class="guide-steps">
            <li v-for="step in guide.modelSteps" :key="step">{{ step }}</li>
          </ul>
          <div v-if="defaults.length" class="guide-defaults">
            <h3>项目默认映射</h3>
            <p>「上游模型」填平台提供的 ID；「模型 ID」是调用本站时使用的名称。</p>
            <ul>
              <li v-for="model in defaults" :key="model.id">
                <code>{{ model.id }}</code>
                <template v-if="model.id !== model.upstream"> → <code>{{ model.upstream }}</code></template>
              </li>
            </ul>
          </div>
        </section>
      </div>

      <template #footer>
        <span class="muted">当前指南：{{ guide.label }}</span>
        <div class="guide-actions">
          <n-button size="small" @click="emit('navigate', 'probes')">模型检测</n-button>
          <n-button size="small" type="primary" @click="emit('navigate', 'providers')">配置渠道</n-button>
        </div>
      </template>
    </DataWorkspace>
  </div>
</template>
