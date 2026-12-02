<template>
  <section class="data-workspace table-surface">
    <div v-if="$slots.toolbar" class="workspace-tools"><slot name="toolbar" /></div>
    <slot />
    <footer v-if="$slots.footer" class="workspace-footer"><slot name="footer" /></footer>
  </section>
</template>
