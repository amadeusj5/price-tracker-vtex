import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WidgetHandle, WidgetOptions } from '../../packages/widget/src/types';
import { createApp } from '../src/app';
import { createMockFetch } from './fake-api';
import { MESSAGES } from '../src/messages';

const INDEX_HTML = readFileSync(resolve(import.meta.dirname, '../index.html'), 'utf8');
const API = 'https://api.example.test';
const SINSA = 'https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p';
const SIMAN_50 = 'https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926';

interface FakeWidget {
  opts: WidgetOptions;
  destroyed: boolean;
}

let widgets: FakeWidget[];
let requests: string[];

function fakeMount(initial: WidgetOptions): WidgetHandle {
  const widget: FakeWidget = { opts: { ...initial }, destroyed: false };
  widgets.push(widget);
  return {
    update(partial) {
      widget.opts = { ...widget.opts, ...partial };
    },
    destroy() {
      widget.destroyed = true;
    },
  };
}

function liveWidget(): FakeWidget | undefined {
  return widgets.filter((widget) => !widget.destroyed).at(-1);
}

function start(pageQuery = '', fetchImpl: typeof fetch = createMockFetch(0), exampleUrls?: string[]) {
  document.body.innerHTML = INDEX_HTML.slice(INDEX_HTML.indexOf('<main'), INDEX_HTML.indexOf('</body>'));
  window.history.replaceState(null, '', `/${pageQuery}`);
  const recordingFetch: typeof fetch = (input, init) => {
    requests.push(String(input));
    return fetchImpl(input, init);
  };
  return createApp({
    doc: document,
    win: window,
    fetchImpl: recordingFetch,
    apiBaseUrl: API,
    mountWidget: fakeMount,
    exampleUrls,
  });
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

beforeEach(() => {
  widgets = [];
  requests = [];
});

describe('product photos', () => {
  it("shows the SKU's photos as VTEX thumbnails", async () => {
    const app = start();
    await app.search(SINSA);

    const images = [...$('product-images').querySelectorAll('img')];
    expect($('product-images').hidden).toBe(false);
    expect(images).toHaveLength(3);
    expect(images[0].src).toContain('/arquivos/ids/1031134-240-240/');
    expect(images[0].alt).toBe('CEMENTO GRIS CANAL 42.5KGS, foto 1');
  });

  it('hides the gallery when the SKU has no photos', async () => {
    const app = start();
    await app.search('https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926');

    expect($('product-images').hidden).toBe(true);
    expect($('product-images').children).toHaveLength(0);
  });
});

describe('example product', () => {
  it('stays hidden without an example URL', () => {
    start();
    expect($('example-button').hidden).toBe(true);
  });

  it('loads the configured example product', async () => {
    start('', createMockFetch(0), [SINSA]);
    expect($('example-button').hidden).toBe(false);

    $('example-button').click();
    await vi.waitFor(() => expect(requests).toEqual([`${API}/v1/history?url=${encodeURIComponent(SINSA)}`]));

    expect($<HTMLInputElement>('url-input').value).toBe(SINSA);
  });

  it('loads the next example on each click and starts over after the last', async () => {
    const SIMAN = 'https://ni.siman.com/frag-happy-w-100ml-421786/p';
    start('', createMockFetch(0), [SINSA, SIMAN]);

    for (const expected of [SINSA, SIMAN, SINSA]) {
      $('example-button').click();
      await vi.waitFor(() => expect($<HTMLInputElement>('url-input').value).toBe(expected));
    }
  });
});

describe('search', () => {
  it('loads the SINSA SKU from a pasted product URL', async () => {
    const app = start();
    await app.search(SINSA);

    expect(requests).toEqual([`${API}/v1/history?url=${encodeURIComponent(SINSA)}`]);
    expect(liveWidget()?.opts.state).toBe('ready');
    expect(liveWidget()?.opts.data?.sku.sku_id).toBe('100397771');
    expect($('product-name').textContent).toBe('CEMENTO GRIS CANAL 42.5KGS');
    expect($('product-store').textContent).toBe('SINSA');
    expect($<HTMLAnchorElement>('product-link').href).toBe(SINSA);
    expect($<HTMLAnchorElement>('product-link').rel).toContain('noopener');
  });

  it('puts the searched URL in the page address so it can be shared', async () => {
    const app = start();
    await app.search(`Mira esto ${SINSA} está barato`);

    expect(new URL(window.location.href).searchParams.get('url')).toBe(SINSA);
    expect(requests).toHaveLength(1);
  });

  it('loads the Simán 50 ml variant and lists both variants', async () => {
    const app = start();
    await app.search(SIMAN_50);

    const data = liveWidget()?.opts.data;
    expect(data?.sku.sku_id).toBe('2003926');
    expect(data?.variants.map((variant) => variant.sku_id)).toEqual(['2003940', '2003926']);
    expect(liveWidget()?.opts.onVariantChange).toBeTypeOf('function');
  });

  it('switching variant fetches by store and sku and updates the same widget', async () => {
    const app = start();
    await app.search(SIMAN_50);
    const widget = liveWidget();

    widget?.opts.onVariantChange?.('2003940');
    expect(widget?.opts.state).toBe('loading');
    await vi.waitFor(() => expect(widget?.opts.state).toBe('ready'));

    expect(requests.at(-1)).toBe(`${API}/v1/history?store=siman_ni&sku=2003940`);
    expect(widget?.opts.data?.sku.sku_id).toBe('2003940');
    expect(widgets).toHaveLength(1);
    expect(new URL(window.location.href).searchParams.get('url')).toBe(
      'https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003940',
    );
  });

  it('ignores a response that arrives after a newer search', async () => {
    const app = start('', createMockFetch(20));
    const first = app.search(SIMAN_50);
    const second = app.search(SINSA);
    await Promise.all([first, second]);

    expect(liveWidget()?.opts.data?.sku.sku_id).toBe('100397771');
  });
});

describe('direct links', () => {
  it('?url= loads the history on page load', async () => {
    start(`?url=${encodeURIComponent(SINSA)}`);

    await vi.waitFor(() => expect(liveWidget()?.opts.state).toBe('ready'));
    expect($<HTMLInputElement>('url-input').value).toBe(SINSA);
    expect(liveWidget()?.opts.data?.sku.sku_id).toBe('100397771');
  });

  it('an invalid ?url= shows the validation message without calling the API', () => {
    start(`?url=${encodeURIComponent('https://www.amazon.com/x/p')}`);

    expect($('message').textContent).toBe(MESSAGES.unsupported_store);
    expect(requests).toHaveLength(0);
  });
});

describe('error messages', () => {
  it.each([
    ['', MESSAGES.empty],
    ['hola', MESSAGES.not_url],
    ['https://www.amazon.com/dp/B000', MESSAGES.unsupported_store],
    ['https://ni.siman.com/mujer/blusas', MESSAGES.not_product],
  ])('client validation of %j', async (input, message) => {
    const app = start();
    await app.search(input);

    expect($('message').textContent).toBe(message);
    expect($('message').hidden).toBe(false);
    expect($('result').hidden).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('404 not_tracked_yet', async () => {
    const app = start();
    await app.search('https://www.sinsa.com.ni/producto-nuevo-999/p');

    expect($('message').textContent).toBe(MESSAGES.not_tracked_yet);
    expect($('retry-button').hidden).toBe(true);
    expect($('result').hidden).toBe(true);
  });

  it('5xx shows the retry message and button', async () => {
    const app = start();
    await app.search('https://www.sinsa.com.ni/mock-500/p');

    expect($('message').textContent).toBe(MESSAGES.unavailable);
    expect($('retry-button').hidden).toBe(false);
  });

  it('a network failure shows the retry message, and retrying repeats the request', async () => {
    const app = start();
    await app.search('https://www.sinsa.com.ni/mock-red/p');
    expect($('message').textContent).toBe(MESSAGES.unavailable);

    $('retry-button').click();
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toBe(requests[0]);
  });

  it('a 200 with an unexpected body is treated as unavailable', async () => {
    const app = start('', async () => new Response('{"hello":1}', { status: 200 }));
    await app.search(SINSA);

    expect($('message').textContent).toBe(MESSAGES.unavailable);
  });

  it('a new search after an error mounts the widget on a fresh host', async () => {
    const app = start();
    await app.search(SINSA);
    const firstHost = liveWidget()?.opts.host;
    await app.search('https://www.sinsa.com.ni/producto-nuevo-999/p');
    await app.search(SINSA);

    expect(widgets[0].destroyed).toBe(true);
    expect(liveWidget()?.opts.host).not.toBe(firstHost);
    expect(liveWidget()?.opts.host.isConnected).toBe(true);
  });
});

describe('product link', () => {
  it('is hidden when the API returns a URL outside the supported stores', async () => {
    const fixture = JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../../fixtures/history/sinsa-no-variants.json'), 'utf8'),
    );
    fixture.product.url = 'javascript:alert(1)';
    const app = start('', async () => new Response(JSON.stringify(fixture), { status: 200 }));
    await app.search(SINSA);

    expect($('product-link').hidden).toBe(true);
    expect($('product-link').getAttribute('href')).toBeNull();
  });
});

describe('share', () => {
  it('uses navigator.share when available', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'share', { value: share, configurable: true });
    const app = start();
    await app.search(SINSA);

    $('share-button').click();
    await vi.waitFor(() => expect(share).toHaveBeenCalledOnce());
    expect(share.mock.calls[0][0].url).toBe(window.location.href);
    Reflect.deleteProperty(window.navigator, 'share');
  });

  it('copies the link when navigator.share is missing', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true });
    const app = start();
    await app.search(SINSA);

    $('share-button').click();
    await vi.waitFor(() => expect($('share-feedback').textContent).toBe('Enlace copiado'));
    expect(writeText).toHaveBeenCalledWith(window.location.href);
  });
});
