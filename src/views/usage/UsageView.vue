<script setup lang="ts">
import UsageFilters from '@/components/usage/UsageFilters.vue'
import UsagePanel from '@/components/usage/UsagePanel.vue'
import { useConsoleStore } from '@/store/console'
const { stats, loading } = useConsoleStore()
</script>

<template>
  <div class="view-stack usage-page">
    <div class="filter-surface"><UsageFilters /></div>
    <UsagePanel :stats="stats" :loading="loading" />
  </div>
</template>
