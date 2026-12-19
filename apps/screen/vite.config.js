import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import { accountBase } from './src/account.js';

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

const screen = {
  base: './',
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
};

export default defineConfig(({ mode }) => {
  const { VITE_IDENTITY_MODE: identity, VITE_API_BASE: base } = loadEnv(mode, process.cwd(), 'VITE_');
  const demo = !identity || identity === 'demo';
  const server = {
    host: '127.0.0.1', strictPort: true, port: demo ? 5173 : 3102,
    proxy: demo ? { '/api': 'http://127.0.0.1:8100' } : undefined
  };
  return {
    ...screen, server, preview: server,
    define: {
      'globalThis.__SCREEN_MODE__': JSON.stringify(demo ? 'demo' : 'local'),
      'globalThis.__SCREEN_API__': JSON.stringify(identity === 'local' ? accountBase(base) : null)
    }
  };
});
