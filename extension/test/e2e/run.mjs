#!/usr/bin/env node
// Optional E2E against the live stores with the unpacked extension (docs/extension.md#tests).
// Build first against a running API (`npm run build -w @price-tracker-vtex/extension`), then `npm run e2e -w …`.
// Needs a Chromium that still accepts --load-extension (Playwright's Chromium / Chrome for Testing, not
// branded Chrome). Set PTNI_CHROMIUM to its executable if Playwright's own download is not installed.
// Be polite: images, media and fonts are blocked and pages are visited one at a time.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const extensionDir = join(dirname(fileURLToPath(import.meta.url)), '../..');
const distDir = join(extensionDir, 'dist');
const shotsDir = process.env.PTNI_SHOTS ?? join(extensionDir, '../tmp/e2e');
mkdirSync(shotsDir, { recursive: true });
const PRODUCTS_PER_STORE = Number(process.env.PTNI_PRODUCTS ?? 10);

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36';
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const context = await chromium.launchPersistentContext('', {
  executablePath: process.env.PTNI_CHROMIUM || undefined,
  headless: process.env.PTNI_HEADED !== '1',
  viewport: { width: 1366, height: 900 },
  // Simán serves a different page to the "HeadlessChrome" user agent.
  userAgent: USER_AGENT,
  args: [`--disable-extensions-except=${distDir}`, `--load-extension=${distDir}`],
});
await context.route('**/*', (route) =>
  ['image', 'media', 'font'].includes(route.request().resourceType()) ? route.abort() : route.continue(),
);

const extensionErrors = [];
function watchErrors(page, label) {
  page.on('console', (message) => {
    const text = message.text();
    const location = message.location()?.url ?? '';
    if (message.type() === 'error' && (location.startsWith('chrome-extension://') || /ptni/i.test(text))) {
      extensionErrors.push(`${label}: ${text}`);
    }
  });
  page.on('pageerror', (error) => {
    if (/ptni|chrome-extension:\/\//i.test(String(error.stack))) extensionErrors.push(`${label}: ${error}`);
  });
}

const widgetInfo = (page) =>
  page.evaluate(() => {
    const root = document.getElementById('ptni-root');
    if (!root) return null;
    const previous = root.previousElementSibling;
    return {
      slug: root.dataset.slug,
      sku: root.dataset.sku,
      state: root.dataset.state,
      floating: Boolean(root.closest('#ptni-floating') || root.parentElement?.id === 'ptni-floating'),
      afterGallery: Boolean(
        previous && (previous.matches('[class*="productImagesContainer"]') || previous.querySelector('[class*="productImagesContainer"]')),
      ),
      pageSlug: location.pathname.replace(/^\//, '').replace(/\/p\/?$/, ''),
      hasCard: Boolean(root.shadowRoot?.querySelector('.card')),
    };
  });

async function waitForWidget(page, predicate, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const info = await widgetInfo(page);
    if (info && predicate(info)) return { info, ms: Date.now() - started };
    await page.waitForTimeout(50);
  }
  return { info: await widgetInfo(page), ms: null };
}

const page = await context.newPage();
watchErrors(page, 'main');

// 1. SINSA cement: below the gallery, right SKU, fast.
{
  const startedAt = Date.now();
  await page.goto('https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p', { waitUntil: 'commit' });
  await page.waitForLoadState('domcontentloaded');
  const domReadyMs = Date.now() - startedAt;
  const { info, ms } = await waitForWidget(page, (i) => i.state !== 'loading' && i.hasCard, 20000);
  check('SINSA: widget below the gallery', Boolean(info?.afterGallery), JSON.stringify(info));
  check('SINSA: SKU 100397771', info?.sku === '100397771');
  check('SINSA: shown after DOMContentLoaded', ms !== null, `${ms} ms after DOMContentLoaded (${domReadyMs} ms to DOMContentLoaded)`);
  await page.locator('#ptni-root').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shotsDir, 'sinsa-cemento.png') });

  const isolation = await page.evaluate(() => {
    const root = document.getElementById('ptni-root');
    const title = root.shadowRoot.querySelector('h2');
    const leakedStyles = [...document.querySelectorAll('style')].some((style) => /ptni|\.u-over|\.chip/.test(style.textContent));
    return { titleFont: getComputedStyle(title).fontFamily, leakedStyles };
  });
  check('Shadow DOM: widget styles stay inside', !isolation.leakedStyles, JSON.stringify(isolation));
}

// 2. Simán perfume: default 100 ml, then 50 ml without reload.
{
  await page.goto('https://ni.siman.com/frag-happy-w-100ml-421786/p', { waitUntil: 'domcontentloaded' });
  const initial = await waitForWidget(page, (i) => i.state !== 'loading' && i.hasCard, 20000);
  check('Simán: default SKU 2003940 (100 ml)', initial.info?.sku === '2003940', JSON.stringify(initial.info));
  check('Simán: widget below the gallery', Boolean(initial.info?.afterGallery));
  const marker = await page.evaluate(() => (window.__ptniE2E = Math.random()));
  await page.waitForSelector('.vtex-store-components-3-x-skuSelectorItem', { timeout: 15000 });
  const items = await page.$$('.vtex-store-components-3-x-skuSelectorItem');
  let clicked = false;
  for (const item of items) {
    if (/50/.test((await item.textContent()) ?? '')) {
      await item.click();
      clicked = true;
      break;
    }
  }
  const switchedAt = Date.now();
  await page.waitForURL(/skuId=2003926/, { timeout: 5000 }).catch(() => undefined);
  const urlMs = Date.now() - switchedAt;
  const after = await waitForWidget(page, (i) => i.sku === '2003926' && i.state !== 'loading', 5000);
  const sameDocument = (await page.evaluate(() => window.__ptniE2E)) === marker;
  check('Simán: clicking 50 ml sets ?skuId=2003926', clicked && page.url().includes('skuId=2003926'), page.url());
  check('Simán: widget follows the variant without reload', after.ms !== null && sameDocument, `${after.ms} ms after the click (URL changed after ${urlMs} ms)`);
  check('Simán: variant update under 1 s', after.ms !== null && after.ms < 1000, `${after.ms} ms`);
  await page.locator('#ptni-root').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shotsDir, 'siman-happy-50ml.png') });
}

// 3. Related product without reload, on both stores.
for (const start of ['https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p', 'https://ni.siman.com/camisa-m-c-0tb-103188837/p']) {
  await page.goto(start, { waitUntil: 'domcontentloaded' });
  await waitForWidget(page, (i) => i.state !== 'loading', 20000);
  const marker = await page.evaluate(() => (window.__ptniE2E = Math.random()));
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(500);
  }
  // Simán product pages have no related-products shelf for this client; its footer links a product page.
  let target = null;
  for (let attempt = 0; attempt < 20 && !target; attempt++) {
    target = await page.evaluate(() => {
      const current = location.pathname;
      const link = [...document.querySelectorAll('a')].find((a) => {
        const url = new URL(a.href, location.href);
        return url.host === location.host && url.pathname !== current && /\/p$/.test(url.pathname) && a.offsetParent;
      });
      link?.setAttribute('data-ptni-e2e', '1');
      return link?.href ?? null;
    });
    if (!target) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(500);
    }
  }
  if (!target) {
    const seen = await page.evaluate(() => ({
      anchors: document.querySelectorAll('a').length,
      productLinks: [...document.querySelectorAll('a')].filter((a) => /\/p$/.test(new URL(a.href, location.href).pathname)).map((a) => a.getAttribute('href')).slice(0, 5),
      url: location.href,
    }));
    check(`Related navigation (${new URL(start).host})`, false, `no related product link found ${JSON.stringify(seen)}`);
    continue;
  }
  await page.evaluate(() => document.querySelector('a[data-ptni-e2e="1"]').click());
  await page.waitForURL((url) => url.href.startsWith(target), { timeout: 10000 }).catch(() => undefined);
  const after = await waitForWidget(page, (i) => i.slug === i.pageSlug && i.state !== 'loading', 8000);
  const sameDocument = (await page.evaluate(() => window.__ptniE2E)) === marker;
  check(
    `Related navigation (${new URL(start).host}): shows the new product, not the previous one`,
    Boolean(after.info && after.info.slug === after.info.pageSlug && sameDocument),
    `${JSON.stringify(after.info)} sameDocument=${sameDocument}`,
  );
  await page.screenshot({ path: join(shotsDir, `related-${new URL(start).host}.png`) });
}

// 4. Floating panel when the gallery never appears (served locally, no request reaches the store).
{
  await page.route('https://www.sinsa.com.ni/ptni-e2e-sin-galeria-1/p', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><h1>Producto sin galería</h1></body></html>' }),
  );
  await page.goto('https://www.sinsa.com.ni/ptni-e2e-sin-galeria-1/p', { waitUntil: 'domcontentloaded' });
  const { info, ms } = await waitForWidget(page, (i) => i.floating, 8000);
  check('Floating panel when there is no gallery', Boolean(info?.floating), `${ms} ms`);
  await page.screenshot({ path: join(shotsDir, 'floating.png') });
}

// 5. Console: no extension errors over N products per store.
for (const [host, query] of [
  ['www.sinsa.com.ni', 'ft=taladro'],
  ['ni.siman.com', 'ft=camisa'],
]) {
  // From Node, like the collector: Simán answers 403 to this API when called from inside the browser.
  const response = await fetch(`https://${host}/api/catalog_system/pub/products/search?${query}&_from=0&_to=${PRODUCTS_PER_STORE - 1}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  const products = response.ok ? await response.json() : [];
  if (!products.length) console.log(`catalog search on ${host} answered ${response.status}`);
  let shown = 0;
  for (const product of products.slice(0, PRODUCTS_PER_STORE)) {
    await page.goto(`https://${host}/${product.linkText}/p`, { waitUntil: 'domcontentloaded' });
    const { info } = await waitForWidget(page, (i) => i.state !== 'loading' && i.hasCard, 20000);
    if (info && info.slug === product.linkText) shown++;
    await page.waitForTimeout(500);
  }
  check(`${host}: widget on ${shown}/${products.length} products`, products.length > 0 && shown === products.length);
}
check('No extension errors in the console', extensionErrors.length === 0, extensionErrors.join(' | '));

await context.close();
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed · screenshots in ${shotsDir}`);
process.exit(failed.length ? 1 : 0);
