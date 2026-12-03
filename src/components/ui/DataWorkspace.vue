<template>
  <section class="data-workspace table-surface">
    <div v-if="$slots.summary" class="workspace-summary"><slot name="summary" /></div>
    <div v-if="$slots.toolbar" class="workspace-tools"><slot name="toolbar" /></div>
    <div class="workspace-data"><slot /></div>
    <footer v-if="$slots.footer" class="workspace-footer"><slot name="footer" /></footer>
  </section>
</template>