#!/usr/bin/env node
// Builds the unpacked extension into extension/dist.
//   API_BASE_URL=https://… npm run build -w @price-tracker-ni/extension
//   PTNI_MOCK=1 → answers from the widget fixtures, no network (development only).
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { build } from 'vite';
import { createIconPng } from './icon.mjs';

const extensionDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(extensionDir, '..');
const distDir = join(extensionDir, 'dist');

// Local `wrangler dev` default. There is no production Worker URL yet: pass API_BASE_URL when there is.
const DEV_API_BASE_URL = 'http://localhost:8787';
const apiBaseUrl = (process.env.API_BASE_URL || DEV_API_BASE_URL).replace(/\/+$/, '');
const mock = process.env.PTNI_MOCK === '1';

const apiOrigin = new URL(apiBaseUrl);
if (!['http:', 'https:'].includes(apiOrigin.protocol)) {
  throw new Error(`API_BASE_URL must be http(s): ${apiBaseUrl}`);
}

execFileSync(process.execPath, [join(repoRoot, 'scripts/gen-config.mjs')], { stdio: 'inherit' });
const stores = await loadStores();

rmSync(distDir, { recursive: true, force: true });
mkdirSync(join(distDir, 'icons'), { recursive: true });

const define = {
  __API_BASE_URL__: JSON.stringify(apiBaseUrl),
  __MOCK_API__: String(mock),
};

async function bundle(entry, fileName, format) {
  await build({
    configFile: false,
    root: extensionDir,
    logLevel: 'warn',
    define,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      target: 'chrome120',
      minify: 'esbuild',
      copyPublicDir: false,
      lib: { entry: join(extensionDir, entry), formats: [format], name: 'ptni', fileName: () => fileName },
    },
  });
}

// Content scripts cannot be ES modules, so the content bundle is an IIFE; the service worker is a module.
await bundle('src/content/index.ts', 'content.js', 'iife');
await bundle('src/background/index.ts', 'background.js', 'es');

const storeOrigins = stores.flatMap((store) => store.hosts.map((host) => `https://${host}/*`));
const manifest = {
  manifest_version: 3,
  name: 'Historial de precios · SINSA y Simán',
  version: '0.1.0',
  description: 'Muestra el historial de precio de cada producto de SINSA y Simán Nicaragua, debajo de sus fotos.',
  permissions: ['storage'],
  host_permissions: mock ? storeOrigins : [...storeOrigins, `${apiOrigin.origin}/*`],
  background: { service_worker: 'background.js', type: 'module' },
  content_scripts: [{ matches: storeOrigins, js: ['content.js'], run_at: 'document_idle' }],
  icons: { 128: 'icons/128.png' },
};
writeFileSync(join(distDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(join(distDir, 'icons/128.png'), createIconPng(128));

console.log(`extension/dist ready · API_BASE_URL=${mock ? '(mock fixtures)' : apiBaseUrl}`);

async function loadStores() {
  const result = await esbuild({
    entryPoints: [join(extensionDir, 'src/stores.generated.ts')],
    bundle: true,
    format: 'esm',
    write: false,
    platform: 'neutral',
  });
  const source = result.outputFiles[0].text;
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
  const { STORES } = await import(moduleUrl);
  return STORES;
}
