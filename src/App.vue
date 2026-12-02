<script setup lang="ts">
import { NConfigProvider, NMessageProvider, NDialogProvider, NGlobalStyle, zhCN, dateZhCN } from 'naive-ui'
import SessionGate from '@/components/auth/SessionGate.vue'
import { theme } from '@/assets/theme'
</script>

<template>
  <n-config-provider :locale="zhCN" :date-locale="dateZhCN" :theme-overrides="theme">
    <n-global-style />
    <n-message-provider :max="3" :duration="4000" closable><n-dialog-provider><SessionGate /></n-dialog-provider></n-message-provider>
  </n-config-provider>
</template>
