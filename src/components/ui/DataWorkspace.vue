<template>
  <section class="data-workspace">
    <div v-if="$slots.summary" class="workspace-summary"><slot name="summary" /></div>
    <div class="workspace-split" :class="{ 'has-inspector': Boolean($slots.inspector) }">
      <div class="table-surface workspace-primary">
        <div v-if="$slots.toolbar" class="workspace-tools"><slot name="toolbar" /></div>
        <div class="workspace-data"><slot /></div>
        <footer v-if="$slots.footer" class="workspace-footer"><slot name="footer" /></footer>
      </div>
      <aside v-if="$slots.inspector" class="workspace-inspector"><slot name="inspector" /></aside>
    </div>
  </section>
</template>
