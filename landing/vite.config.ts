/// <reference types="vitest/config" />
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { parse } from 'yaml';
import { IMAGE_HOST_SUFFIXES } from './src/images';

const WIDGET_ENTRY = fileURLToPath(new URL('../packages/widget/src/index.ts', import.meta.url));
const WIDGET_STUB = fileURLToPath(new URL('./src/dev/widget-stub.ts', import.meta.url));

// Default for `wrangler dev` on the Worker. Production must pass API_BASE_URL explicitly.
const DEV_API_BASE_URL = 'http://127.0.0.1:8787';

function resolveApiBaseUrl(mode: string, command: 'build' | 'serve', value: string | undefined): string {
  if (value !== undefined && value !== '') {
    const parsed = new URL(value);
    if (command === 'build' && parsed.protocol !== 'https:') {
      throw new Error(`API_BASE_URL must use https:// for a build, got "${value}"`);
    }
    return value.replace(/\/+$/, '');
  }
  if (command === 'build') {
    throw new Error('API_BASE_URL is required to build the landing.');
  }
  return DEV_API_BASE_URL;
}

function resolveWidgetEntry(mode: string, command: 'build' | 'serve'): string {
  if (existsSync(WIDGET_ENTRY)) return WIDGET_ENTRY;
  const allowStub = command === 'serve' || mode === 'test';
  if (!allowStub) {
    throw new Error('packages/widget/src/index.ts not found: a production build needs the real widget.');
  }
  return WIDGET_STUB;
}

// Netlify reads dist/_headers. The CSP only allows the page itself and the Worker, which is what guarantees
// no third-party requests, fonts or trackers.
// Cookieless visit counts, only when site.yaml has a token: its beacon script and where it reports.
const WEB_ANALYTICS_SCRIPT = 'https://static.cloudflareinsights.com';
const WEB_ANALYTICS_REPORT = 'https://cloudflareinsights.com';

// From the WEB_ANALYTICS_TOKEN build variable, not the repo, so a copy of this project never reports to our account.
function webAnalyticsToken(value: string | undefined): string {
  const token = value ?? '';
  if (token && !/^[A-Za-z0-9]+$/.test(token)) throw new Error('WEB_ANALYTICS_TOKEN must be letters and digits');
  return token;
}

function webAnalyticsTag(token: string): string {
  if (!token) return '';
  return `<script defer src="${WEB_ANALYTICS_SCRIPT}/beacon.min.js" data-cf-beacon='{"token": "${token}"}'></script>`;
}

function securityHeaders(apiBaseUrl: string, mode: string, analyticsToken: string): Plugin {
  const analytics = analyticsToken !== '';
  const apiOrigin = ` ${new URL(apiBaseUrl).origin}`;
  const connectSrc = `'self'${apiOrigin}${analytics ? ` ${WEB_ANALYTICS_REPORT}` : ''}`;
  const csp = [
    "default-src 'self'",
    `connect-src ${connectSrc}`,
    `img-src 'self' data: ${IMAGE_HOST_SUFFIXES.map((suffix) => `https://*${suffix}`).join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `script-src 'self'${analytics ? ` ${WEB_ANALYTICS_SCRIPT}` : ''}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  return {
    name: 'ptni-security-headers',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: [
          '/*',
          `  Content-Security-Policy: ${csp}`,
          '  Cross-Origin-Opener-Policy: same-origin',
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

const CONFIG_DIR = fileURLToPath(new URL('../config/', import.meta.url));

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

interface StoreEntry {
  name: string;
  country: string;
  hosts: string[];
  base_url: string;
  /** Landing only: /logos/<file> from landing/public, or an image host the CSP allows (src/images.ts). */
  logo_url?: string;
  /** Landing only: keeps just the symbol at the start ("left") or end ("right") of a wide wordmark, for the round logo. */
  logo_crop?: 'left' | 'right';
  /** Landing only: one line about what the store sells. */
  description?: string;
  active: boolean;
}

function readSiteConfig() {
  return parse(readFileSync(`${CONFIG_DIR}site.yaml`, 'utf8'));
}

function readSite() {
  return readSiteConfig().landing;
}

/** A copy of Ko-fi's button, as plain HTML: their widget script would need a looser CSP and load a third party on every visit. */
const CUP_ICON =
  '<svg class="kofi-cup" viewBox="0 0 24 20" aria-hidden="true" focusable="false">' +
  '<path d="M2 3h15v8a6 6 0 0 1-6 6H8a6 6 0 0 1-6-6z" fill="#fff"/>' +
  '<path d="M17 5h1.5a3.5 3.5 0 0 1 0 7H17" fill="none" stroke="#fff" stroke-width="2.2"/>' +
  '<path d="M9.5 13.2 6.6 10.4a1.9 1.9 0 0 1 2.9-2.4 1.9 1.9 0 0 1 2.9 2.4z" fill="#ff5e5b"/></svg>';

/** The "¿Un cafecito?" donate button in the footer, or nothing while site.yaml has no donate_url. */
function donateLink(url: string | undefined): string {
  if (!url) return '';
  if (!/^https:\/\//.test(url)) throw new Error(`config/site.yaml: landing.donate_url must be https://, got "${url}"`);
  return `<a class="kofi-button" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${CUP_ICON}<span>¿Un cafecito?</span></a>`;
}

/** The Chrome Web Store button, or a "coming soon" note while the extension has no store page. */
// Our own button: Google's rules allow its Chrome Web Store logo only inside its official, unmodified badge.
const PUZZLE_ICON =
  '<svg class="cws-button-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
  '<path d="M10 3a2 2 0 0 1 4 0v2h4a1 1 0 0 1 1 1v4h-2a2 2 0 0 0 0 4h2v4a1 1 0 0 1-1 1h-4v-2a2 2 0 0 0-4 0v2H6a1 1 0 0 1-1-1v-4h2a2 2 0 0 0 0-4H5V6a1 1 0 0 1 1-1h4z" fill="currentColor"/></svg>';

/** The "Agregar a Chrome" button, or a "coming soon" note while the extension has no store page. */
function extensionCta(storeUrl: string | undefined): string {
  if (!storeUrl) return '<p class="soon">Próximamente en Chrome Web Store</p>';
  if (!/^https:\/\//.test(storeUrl)) throw new Error(`config/site.yaml: extension.store_url must be https://, got "${storeUrl}"`);
  return [
    `<a class="cws-button" href="${escapeHtml(storeUrl)}" target="_blank" rel="noopener noreferrer">`,
    PUZZLE_ICON,
    '<span class="cws-button-text"><span class="cws-button-big">Agregar a Chrome</span><span class="cws-button-small">Gratis · Chrome Web Store</span></span>',
    '<span class="sr-only">(se abre en otra pestaña)</span>',
    '</a>',
  ].join('');
}

/** "o mira un ejemplo" products from site.yaml, loaded one per click in turn. */
function readExampleUrls(): string[] {
  const urls: unknown = readSite().example_urls ?? [];
  if (!Array.isArray(urls) || urls.some((url) => typeof url !== 'string' || !url.startsWith('https://'))) {
    throw new Error('config/site.yaml: landing.example_urls must be a list of https:// product links');
  }
  return urls;
}

function activeStores(): StoreEntry[] {
  const stores: StoreEntry[] = parse(readFileSync(`${CONFIG_DIR}stores.yaml`, 'utf8')).stores;
  return stores.filter((store) => store.active);
}

// The store's logo from stores.yaml (logo_url), or else its initial.
function storeLogo(store: StoreEntry): string {
  if (store.logo_url) {
    // A local copy under landing/public/logos/ (img-src 'self'), or a VTEX image host the CSP allows.
    const isLocal = /^\/logos\/[\w.-]+$/.test(store.logo_url);
    const isVtexImage = store.logo_url.startsWith('https://')
      && IMAGE_HOST_SUFFIXES.some((suffix) => new URL(store.logo_url!).hostname.endsWith(suffix));
    if (!isLocal && !isVtexImage) {
      throw new Error(`config/stores.yaml: store "${store.key}" logo_url must be /logos/<file> or https:// on ${IMAGE_HOST_SUFFIXES.join(' or ')}`);
    }
    if (isLocal && !existsSync(fileURLToPath(new URL(`./public${store.logo_url}`, import.meta.url)))) {
      throw new Error(`config/stores.yaml: store "${store.key}" logo_url ${store.logo_url} is not in landing/public`);
    }
    if (store.logo_crop !== undefined && store.logo_crop !== 'left' && store.logo_crop !== 'right') {
      throw new Error(`config/stores.yaml: store "${store.key}" logo_crop must be "left" or "right"`);
    }
    const crop = store.logo_crop ? ` store-logo-crop store-logo-crop-${store.logo_crop}` : '';
    return `<img class="store-logo${crop}" src="${escapeHtml(store.logo_url)}" alt="" width="28" height="28" loading="lazy" decoding="async" />`;
  }
  return `<span class="store-initial" aria-hidden="true">${escapeHtml(store.name.charAt(0).toUpperCase())}</span>`;
}

function storeCard(store: StoreEntry, countryNames: Intl.DisplayNames): string {
  const host = store.hosts[0].replace(/^www\./, '');
  const country = countryNames.of(store.country) ?? store.country;
  const description = store.description ? `<span class="store-description">${escapeHtml(store.description)}</span>` : '';
  return [
    '<li>',
    `<a class="store" href="${escapeHtml(store.base_url)}" target="_blank" rel="noopener noreferrer">`,
    `<span class="store-mark">${storeLogo(store)}</span>`,
    '<span class="store-text">',
    `<span class="store-name">${escapeHtml(store.name)}</span>`,
    description,
    `<span class="store-meta">${escapeHtml(host)} · ${escapeHtml(country)}</span>`,
    '</span>',
    '<span class="sr-only">(se abre en otra pestaña)</span>',
    '</a>',
    '</li>',
  ].join('');
}

/** rel=canonical for a built page, or nothing while site.yaml has no site_url. */
function canonicalTag(siteUrl: string | undefined, pagePath: string): string {
  if (!siteUrl) return '';
  if (!/^https:\/\/.+\/$/.test(siteUrl)) throw new Error(`config/site.yaml: landing.site_url must be https:// and end in /, got "${siteUrl}"`);
  const route = pagePath.replace(/^\//, '').replace(/index\.html$/, '');
  return `<link rel="canonical" href="${escapeHtml(siteUrl + route)}" />`;
}

// index.html carries %SITE_…% placeholders: texts from config/site.yaml, stores from config/stores.yaml.
function siteTexts(analyticsToken: string): Plugin {
  const site = readSite();
  const storeUrl: string | undefined = readSiteConfig().extension?.store_url;
  const stores = activeStores();
  const countryNames = new Intl.DisplayNames(['es'], { type: 'region' });
  const text: Record<string, string> = {
    SITE_BRAND: site.brand,
    SITE_TITLE: site.title,
    SITE_HEADING: site.heading,
    SITE_SUBTITLE: site.subtitle,
    SITE_SHARE_DESCRIPTION: site.share_description,
    SITE_EXAMPLE_URL: `${stores[0].base_url}/…/p`,
    SITE_STORE_NAMES: stores.map((store) => store.name).join(' · '),
    // "A, B y C", for running text.
    SITE_STORE_LIST: stores.length > 1
      ? `${stores.slice(0, -1).map((store) => store.name).join(', ')} y ${stores[stores.length - 1].name}`
      : stores.map((store) => store.name).join(''),
  };
  const html: Record<string, string> = {
    SITE_STORE_CARDS: stores.map((store) => storeCard(store, countryNames)).join('\n'),
    SITE_EXTENSION_CTA: extensionCta(storeUrl),
    SITE_DONATE_LINK: donateLink(site.donate_url),
    SITE_WEB_ANALYTICS: webAnalyticsTag(analyticsToken),
  };
  return {
    name: 'ptni-site-texts',
    transformIndexHtml(page, ctx) {
      return page.replace(/%(SITE_[A-Z_]+)%/g, (placeholder, key: string) => {
        if (key === 'SITE_CANONICAL') return canonicalTag(site.site_url, ctx.path);
        if (key in html) return html[key];
        if (key in text) return escapeHtml(text[key]);
        throw new Error(`index.html: unknown placeholder ${placeholder}`);
      });
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), ''), ...process.env };
  const apiBaseUrl = resolveApiBaseUrl(mode, command, env.API_BASE_URL);
  const repoUrl = env.REPO_URL ?? '';
  const analyticsToken = webAnalyticsToken(env.WEB_ANALYTICS_TOKEN);
  const exampleUrls = readExampleUrls();
  // Subpath the site is served under; Netlify serves it at the root.
  const basePath = env.BASE_PATH ?? '/';

  return {
    base: basePath,
    resolve: {
      alias: { 'ptni:widget': resolveWidgetEntry(mode, command) },
    },
    define: {
      __API_BASE_URL__: JSON.stringify(apiBaseUrl),
      __REPO_URL__: JSON.stringify(repoUrl),
      __EXAMPLE_URLS__: JSON.stringify(exampleUrls),
    },
    plugins: [siteTexts(analyticsToken), securityHeaders(apiBaseUrl, mode, analyticsToken)],
    build: {
      target: 'es2020',
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          main: fileURLToPath(new URL('./index.html', import.meta.url)),
          privacidad: fileURLToPath(new URL('./privacidad/index.html', import.meta.url)),
        },
      },
    },
    test: {
      environment: 'happy-dom',
      include: ['test/**/*.test.ts'],
    },
  };
});
