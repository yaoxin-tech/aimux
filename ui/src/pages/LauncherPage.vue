<script setup lang="ts">
import QuickLauncher from '@/components/composed/QuickLauncher.vue';
</script>

<template>
  <div class="launcher-page">
    <QuickLauncher standalone />
  </div>
</template>

<style scoped>
.launcher-page {
  display: grid;
  place-items: center;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background: transparent;
}
</style>
