import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type ProxyOptions } from 'vite';
import vue from '@vitejs/plugin-vue';

const backend = 'http://127.0.0.1:4783';
let lastWarnAt = 0;

function localProxy(): ProxyOptions {
  return {
    target: backend,
    configure: (proxy) => {
      proxy.on('error', (err, _req, res) => {
        const code = (err as NodeJS.ErrnoException).code || err.message;
        const hint = `本地 aimux 服务未启动（${backend}）。请先运行 npm run dev:server，或使用根目录 dev-desktop.cmd 一键启动。`;
        if (Date.now() - lastWarnAt > 5000) {
          lastWarnAt = Date.now();
          console.error(`\n[aimux] ${hint}（${code}）\n`);
        }
        if ('writeHead' in res && !res.headersSent) {
          res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: hint }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': localProxy(),
      '/p': localProxy(),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
