<script setup lang="ts">
import UsagePanel from '@/components/usage/UsagePanel.vue'
import UsageRanking from '@/components/usage/UsageRanking.vue'
import { useConsoleStore } from '@/store/console'
import type { UsageGroup } from '@/types'

const emit = defineEmits<{ navigate: [route: 'requests'] }>()
const { stats, loading, applyUsageGroup } = useConsoleStore()

function viewRequests(group: UsageGroup, id: string) {
  applyUsageGroup(group, id)
  emit('navigate', 'requests')
}
</script>

<template>
  <div class="view-stack usage-page">
    <UsagePanel :stats="stats" :loading="loading">
      <UsageRanking :stats="stats" :loading="loading" @view-requests="viewRequests" />
    </UsagePanel>
  </div>
</template>
