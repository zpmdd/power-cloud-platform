import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// Use the notices from the locked packages for both development and distribution.
const notices = [
  'three/LICENSE',
  'echarts/NOTICE',
  'echarts/LICENSE',
  'zrender/LICENSE',
  'tslib/LICENSE.txt',
  '@fontsource/barlow-semi-condensed/LICENSE'
].map(path => {
  const text = readFileSync(new URL(`./node_modules/${path}`, import.meta.url), 'utf8');
  return `=== ${path} ===\n\n${text}\n`;
}).join('\n');

const server = {
  host: '127.0.0.1',
  port: 5173,
  strictPort: true,
  proxy: { '/api': 'http://127.0.0.1:8100' }
};

export default defineConfig({
  base: './',
  server,
  preview: server,
  plugins: [{
    name: 'runtime-notices',
    configureServer(dev) {
      dev.middlewares.use('/licenses.txt', (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(notices);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: notices });
    }
  }],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/three/build/three.core.js')) return 'three-core';
          if (id.includes('/node_modules/three/')) return 'three-webgl';
          if (id.includes('/node_modules/zrender/')) return 'zrender';
          if (id.includes('/node_modules/echarts/')) return 'echarts';
        }
      }
    }
  }
});
