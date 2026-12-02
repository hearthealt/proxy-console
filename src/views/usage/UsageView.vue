<script setup lang="ts">
import UsageFilters from '@/components/usage/UsageFilters.vue'
import UsagePanel from '@/components/usage/UsagePanel.vue'
import { useConsoleStore } from '@/store/console'
const { stats, loading } = useConsoleStore()
</script>

<template>
  <UsageFilters />
  <UsagePanel :stats="stats" :loading="loading" />
</template>
