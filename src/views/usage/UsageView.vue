<script setup lang="ts">
import UsagePanel from '@/components/usage/UsagePanel.vue'
import { useConsoleStore } from '@/store/console'
const { stats, loading } = useConsoleStore()
</script>

<template>
  <div class="view-stack usage-page">
    <UsagePanel :stats="stats" :loading="loading" />
  </div>
</template>
