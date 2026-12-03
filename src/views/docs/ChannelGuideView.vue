<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NIcon } from 'naive-ui'
import { ArrowUpRight } from '@vicons/tabler'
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
  <DataWorkspace class="channel-guide" aria-label="渠道接入">
    <template #toolbar>
      <nav class="channel-guide-tabs" aria-label="选择渠道类型">
        <a v-for="type in types" :key="type" :href="channelGuideHref(type)" :aria-current="selected === type ? 'page' : undefined">{{ channelGuides[type].label }}</a>
      </nav>
    </template>
    <div class="guide-columns">
      <section aria-labelledby="guide-credential-title">
        <h2 id="guide-credential-title">怎么获取凭据</h2>
        <p v-if="guide.credentialNotice" class="guide-access-note">{{ guide.credentialNotice }}</p>
        <div v-for="flow in guide.credentialFlows" :key="flow.links[0].href" class="guide-flow">
          <h3 v-if="flow.title">{{ flow.title }}</h3>
          <div class="guide-links">
            <n-button v-for="link in flow.links" :key="link.href" tag="a" :href="link.href" target="_blank" rel="noopener noreferrer" size="small" secondary type="primary">
              {{ link.label }}<template #icon><n-icon :component="ArrowUpRight" /></template>
            </n-button>
          </div>
          <ol class="guide-steps"><li v-for="step in flow.steps" :key="step">{{ step }}</li></ol>
        </div>
        <h3 class="guide-field-title">拿到后填哪里</h3>
        <dl class="guide-fields">
          <div v-for="field in guide.fields" :key="field.name">
            <dt>{{ field.name }}<span :class="{ required: field.required }">{{ field.required ? '启用必填' : '选填' }}</span></dt>
            <dd>{{ field.description }}</dd>
          </div>
        </dl>
      </section>
      <section aria-labelledby="guide-model-title">
        <h2 id="guide-model-title">怎么获取模型 ID</h2>
        <div v-if="guide.modelLinks?.length" class="guide-links">
          <n-button v-for="link in guide.modelLinks" :key="link.href" tag="a" :href="link.href" target="_blank" rel="noopener noreferrer" size="small" secondary type="primary">
            {{ link.label }}<template #icon><n-icon :component="ArrowUpRight" /></template>
          </n-button>
        </div>
        <ul class="guide-steps"><li v-for="step in guide.modelSteps" :key="step">{{ step }}</li></ul>
        <div v-if="defaults.length" class="guide-defaults">
          <h3>项目默认映射</h3>
          <p>「上游模型」填平台提供的 ID；「模型 ID」是调用本站时使用的名称。</p>
          <ul>
            <li v-for="model in defaults" :key="model.id"><code>{{ model.id }}</code><template v-if="model.id !== model.upstream"> → <code>{{ model.upstream }}</code></template></li>
          </ul>
        </div>
      </section>
    </div>
    <template #footer>
      <div class="guide-actions">
        <n-button size="small" @click="emit('navigate', 'probes')">模型检测</n-button>
        <n-button size="small" type="primary" @click="emit('navigate', 'providers')">配置渠道</n-button>
      </div>
    </template>
  </DataWorkspace>
</template>

<style scoped>
.channel-guide-tabs { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; padding: 8px 12px; }
.channel-guide-tabs a { display: grid; place-items: center; min-height: 36px; padding: 0 12px; border-radius: var(--radius-sm); color: var(--text-secondary); font-weight: 600; text-align: center; }
.channel-guide-tabs a:hover { color: var(--accent); background: var(--surface-alt); }
.channel-guide-tabs a[aria-current] { color: var(--accent); background: var(--accent-soft); }
.channel-guide-tabs a:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.guide-columns { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
.guide-columns > section { min-width: 0; padding: 16px; }
.guide-columns > section + section { border-left: 1px solid var(--border); }
.guide-columns h2, .guide-columns h3 { margin: 0; color: var(--text-strong); font-weight: 650; }
.guide-columns h2 { font-size: 15px; }
.guide-columns h3 { font-size: 13px; }
.guide-access-note { margin: 8px 0 0; color: var(--text-secondary); }
.guide-flow { margin-top: 12px; }
.guide-flow + .guide-flow, .guide-columns .guide-field-title { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border-subtle); }
.guide-fields { margin: 2px 0 0; }
.guide-fields > div { padding: 10px 0; }
.guide-fields > div + div { border-top: 1px solid var(--border-subtle); }
.guide-fields dt { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; font-weight: 650; }
.guide-fields dt span { color: var(--text-secondary); font-weight: 400; font-size: 12px; }
.guide-fields dt span.required { color: var(--accent); }
.guide-fields dd { margin: 4px 0 0; color: var(--text-secondary); overflow-wrap: anywhere; }
.guide-links, .guide-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.guide-columns h2 + .guide-links, .guide-flow h3 + .guide-links { margin-top: 8px; }
.guide-steps { margin: 8px 0 0; padding-inline-start: 20px; color: var(--text-secondary); }
.guide-steps > li + li { margin-top: 6px; }
.guide-defaults { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--border-subtle); }
.guide-defaults p { margin: 4px 0 0; color: var(--text-secondary); font-size: 12px; }
.guide-defaults ul { list-style: none; display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 0; padding: 0; }
.guide-defaults li { min-width: 0; padding: 4px 8px; border-radius: var(--radius-sm); background: var(--surface-alt); overflow-wrap: anywhere; }
.guide-actions { margin-inline-start: auto; }
@media (max-width: 800px) {
  .guide-columns { grid-template-columns: minmax(0, 1fr); }
  .guide-columns > section + section { border-left: 0; border-top: 1px solid var(--border); }
}
@media (max-width: 500px) {
  .channel-guide-tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 100%; padding: 6px 8px; }
  .channel-guide-tabs a { min-height: 40px; padding-inline: 6px; }
  .guide-columns > section { padding: 12px; }
}
</style>
