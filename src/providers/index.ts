import { defineAsyncComponent } from 'vue'
import type { ProviderType } from '@/types'

export const providerForms = {
  workbuddy: defineAsyncComponent(() => import('@/providers/workbuddy/Fields.vue')),
  openrouter: defineAsyncComponent(() => import('@/providers/openrouter/Fields.vue')),
  zai: defineAsyncComponent(() => import('@/providers/zai/Fields.vue')),
  doubao: defineAsyncComponent(() => import('@/providers/doubao/Fields.vue')),
  cloudflare: defineAsyncComponent(() => import('@/providers/cloudflare/Fields.vue')),
} satisfies Record<ProviderType, ReturnType<typeof defineAsyncComponent>>
