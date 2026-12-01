/// <reference types="vitest/config" />
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { parse } from 'yaml';

const WIDGET_ENTRY = fileURLToPath(new URL('../packages/widget/src/index.ts', import.meta.url));
const WIDGET_STUB = fileURLToPath(new URL('./src/dev/widget-stub.ts', import.meta.url));

// Default for `wrangler dev` on the Worker. Production must pass API_BASE_URL explicitly.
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

// GitHub Pages cannot send custom headers, so the CSP goes in a <meta> tag (frame-ancestors is not
// honoured there). It only allows the page itself and the Worker, which is what guarantees no
// third-party requests, fonts or trackers.
function contentSecurityPolicy(apiBaseUrl: string, mode: string): Plugin {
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
  ].join('; ');

  return {
    name: 'ptni-content-security-policy',
    apply: 'build',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' }];
    },
  };
}

const CONFIG_DIR = fileURLToPath(new URL('../config/', import.meta.url));

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// index.html carries %SITE_…% placeholders; the texts come from config/site.yaml and the example URL from
// the first store in config/stores.yaml.
function siteTexts(): Plugin {
  const site = parse(readFileSync(`${CONFIG_DIR}site.yaml`, 'utf8')).landing;
  const [firstStore] = parse(readFileSync(`${CONFIG_DIR}stores.yaml`, 'utf8')).stores;
  const values: Record<string, string> = {
    SITE_TITLE: site.title,
    SITE_HEADING: site.heading,
    SITE_SUBTITLE: site.subtitle,
    SITE_SHARE_DESCRIPTION: site.share_description,
    SITE_EXAMPLE_URL: `${firstStore.base_url}/…/p`,
  };
  return {
    name: 'ptni-site-texts',
    transformIndexHtml(html) {
      return html.replace(/%(SITE_[A-Z_]+)%/g, (placeholder, key: string) => {
        if (!(key in values)) throw new Error(`index.html: unknown placeholder ${placeholder}`);
        return escapeHtml(values[key]);
      });
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), ''), ...process.env };
  const apiBaseUrl = resolveApiBaseUrl(mode, command, env.API_BASE_URL);
  const repoUrl = env.REPO_URL ?? '';
  // GitHub Pages serves a project site under /<repo>/; the deploy workflow passes it.
  const basePath = env.BASE_PATH ?? '/';

  return {
    base: basePath,
    resolve: {
      alias: { 'ptni:widget': resolveWidgetEntry(mode, command) },
    },
    define: {
      __API_BASE_URL__: JSON.stringify(apiBaseUrl),
      __REPO_URL__: JSON.stringify(repoUrl),
    },
    plugins: [siteTexts(), contentSecurityPolicy(apiBaseUrl, mode)],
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
