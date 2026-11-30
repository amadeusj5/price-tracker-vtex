/// <reference types="vitest/config" />
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const WIDGET_ENTRY = fileURLToPath(new URL('../packages/widget/src/index.ts', import.meta.url));
const WIDGET_STUB = fileURLToPath(new URL('./src/dev/widget-stub.ts', import.meta.url));

// Default for `wrangler dev` on the Worker (agent 02). Production must pass API_BASE_URL explicitly.
const DEV_API_BASE_URL = 'http://127.0.0.1:8787';

function resolveApiBaseUrl(mode: string, command: 'build' | 'serve', value: string | undefined): string {
  if (mode === 'mock') return 'https://mock.invalid';
  if (value !== undefined && value !== '') {
    const parsed = new URL(value);
    if (command === 'build' && parsed.protocol !== 'https:') {
      throw new Error(`API_BASE_URL must use https:// for a build, got "${value}"`);
    }
    return value.replace(/\/+$/, '');
  }
  if (command === 'build') {
    throw new Error('API_BASE_URL is required to build the landing (or use `npm run build:mock`).');
  }
  return DEV_API_BASE_URL;
}

function resolveWidgetEntry(mode: string, command: 'build' | 'serve'): string {
  if (existsSync(WIDGET_ENTRY)) return WIDGET_ENTRY;
  const allowStub = command === 'serve' || mode === 'mock' || mode === 'test';
  if (!allowStub) {
    throw new Error('packages/widget/src/index.ts not found: a production build needs the real widget.');
  }
  return WIDGET_STUB;
}

// Cloudflare Pages reads dist/_headers. The CSP only allows the page itself and the Worker,
// which is what guarantees no third-party requests, fonts or trackers.
function pagesHeaders(apiBaseUrl: string, mode: string): Plugin {
  const connectSrc = mode === 'mock' ? "'self'" : `'self' ${new URL(apiBaseUrl).origin}`;
  const csp = [
    "default-src 'self'",
    `connect-src ${connectSrc}`,
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  return {
    name: 'ptni-pages-headers',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: [
          '/*',
          `  Content-Security-Policy: ${csp}`,
          '  Referrer-Policy: no-referrer',
          '  X-Content-Type-Options: nosniff',
          '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
          '/assets/*',
          '  Cache-Control: public, max-age=31536000, immutable',
          '',
        ].join('\n'),
      });
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), ''), ...process.env };
  const apiBaseUrl = resolveApiBaseUrl(mode, command, env.API_BASE_URL);
  const repoUrl = env.REPO_URL ?? '';

  return {
    resolve: {
      alias: { 'ptni:widget': resolveWidgetEntry(mode, command) },
    },
    define: {
      __API_BASE_URL__: JSON.stringify(apiBaseUrl),
      __REPO_URL__: JSON.stringify(repoUrl),
    },
    plugins: [pagesHeaders(apiBaseUrl, mode)],
    build: {
      target: 'es2020',
      outDir: 'dist',
      emptyOutDir: true,
    },
    test: {
      environment: 'happy-dom',
      include: ['test/**/*.test.ts'],
    },
  };
});
