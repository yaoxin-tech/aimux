import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // threads pool transfers transformed modules in-memory over MessageChannel;
    // the default forks pool writes extensionless cache files to disk, which
    // endpoint security software on Windows can block with UV_UNKNOWN.
    pool: 'threads',
  },
});
