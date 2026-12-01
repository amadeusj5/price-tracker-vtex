import { describe, expect, it } from 'vitest';
import { adapterForHost, vtexAdapterFor } from '../src/content/adapters/index';
import { STORES } from '../src/stores.generated';
import { normalizeSku, productSlug, readVtexSelection } from '../src/content/adapters/vtex-common';
import { loadPage, PAGES } from './helpers';

const SINSA = 'https://www.sinsa.com.ni';
const SIMAN = 'https://ni.siman.com';
const sinsaAdapter = adapterForHost('www.sinsa.com.ni')!;
const simanAdapter = adapterForHost('ni.siman.com')!;

describe('adapterForHost', () => {
  it('maps every configured host to its store adapter', () => {
    expect(sinsaAdapter.storeKey).toBe('sinsa_ni');
    expect(adapterForHost('sinsa.com.ni')).toBe(sinsaAdapter);
    expect(simanAdapter.storeKey).toBe('siman_ni');
  });

  it('ignores other hosts', () => {
    expect(adapterForHost('www.siman.com')).toBeNull();
    expect(adapterForHost('example.com')).toBeNull();
  });
});

describe('product page detection', () => {
  it('accepts paths ending in /p, with or without query', () => {
    expect(sinsaAdapter.isProductPage(new URL(`${SINSA}/cemento-gris-canal-425kgs-100397771/p`))).toBe(true);
    expect(simanAdapter.isProductPage(new URL(`${SIMAN}/frag-happy-w-100ml-421786/p?skuId=2003926`))).toBe(true);
  });

  it('rejects listings, search and the home page', () => {
    expect(sinsaAdapter.isProductPage(new URL(`${SINSA}/construccion`))).toBe(false);
    expect(sinsaAdapter.isProductPage(new URL(`${SINSA}/`))).toBe(false);
    expect(simanAdapter.isProductPage(new URL(`${SIMAN}/p`))).toBe(false);
    expect(simanAdapter.isProductPage(new URL(`${SIMAN}/perfume?_q=perfume&map=ft`))).toBe(false);
  });

  it('derives the slug like the Worker does', () => {
    expect(productSlug(new URL(`${SIMAN}/frag-happy-w-100ml-421786/p?skuId=2003926`))).toBe('frag-happy-w-100ml-421786');
  });
});

describe('normalizeSku', () => {
  it('drops the leading zeros JSON-LD adds and rejects non-numeric values', () => {
    expect(normalizeSku('000100397771')).toBe('100397771');
    expect(normalizeSku('02003940')).toBe('2003940');
    expect(normalizeSku('0')).toBe('0');
    expect(normalizeSku('abc')).toBeNull();
    expect(normalizeSku('123456789012345678901')).toBeNull();
    expect(normalizeSku(null)).toBeNull();
  });
});

describe('readSelection on saved SINSA pages', () => {
  it.each([
    [PAGES.sinsaCemento, 'cemento-gris-canal-425kgs-100397771', '100397771', 522.57, 522.57],
    [PAGES.sinsaTaladro, 'taladro-percutor-electrico-milwaukee12680w-100804452', '100804452', 5139, 5139],
    [PAGES.sinsaMandril, 'mandril-para-taladro-dewalt12-100775233', '100775233', 759, 759],
  ])('%s → SKU and live price from __STATE__', (page, slug, skuId, price, listPrice) => {
    const selection = sinsaAdapter.readSelection(loadPage(page), new URL(`${SINSA}/${slug}/p`));
    expect(selection).toEqual({ slug, skuId, livePrice: { price, listPrice } });
  });
});

describe('readSelection on saved Simán pages', () => {
  const happyUrl = `${SIMAN}/frag-happy-w-100ml-421786/p`;

  it('uses the first item (100 ml) when the URL has no skuId', () => {
    expect(simanAdapter.readSelection(loadPage(PAGES.simanHappy), new URL(happyUrl))).toEqual({
      slug: 'frag-happy-w-100ml-421786',
      skuId: '2003940',
      livePrice: { price: 3360, listPrice: 4800 },
    });
  });

  it('follows ?skuId= and reads that variant price', () => {
    expect(simanAdapter.readSelection(loadPage(PAGES.simanHappy), new URL(`${happyUrl}?skuId=2003926`))).toEqual({
      slug: 'frag-happy-w-100ml-421786',
      skuId: '2003926',
      livePrice: { price: 2572.5, listPrice: 3675 },
    });
  });

  it('keeps a ?skuId= that __STATE__ does not list, without a live price', () => {
    expect(simanAdapter.readSelection(loadPage(PAGES.simanHappy), new URL(`${happyUrl}?skuId=9999999`))).toEqual({
      slug: 'frag-happy-w-100ml-421786',
      skuId: '9999999',
    });
  });

  it('ignores a malformed ?skuId=', () => {
    const selection = simanAdapter.readSelection(loadPage(PAGES.simanHappy), new URL(`${happyUrl}?skuId=abc`));
    expect(selection?.skuId).toBe('2003940');
  });

  it('picks the right size and colour variant of a shirt', () => {
    const url = new URL(`${SIMAN}/camisa-clasica-de-manga-larga-para-mujer-105334637/p?skuId=9075383`);
    expect(simanAdapter.readSelection(loadPage(PAGES.simanCamisa), url)).toEqual({
      slug: 'camisa-clasica-de-manga-larga-para-mujer-105334637',
      skuId: '9075383',
      livePrice: { price: 2998.88, listPrice: 2998.88 },
    });
  });

  it('reads a discounted shirt with its list price', () => {
    const url = new URL(`${SIMAN}/camisa-m-c-0tb-103188837/p`);
    expect(simanAdapter.readSelection(loadPage(PAGES.simanCamisaHombre), url)).toEqual({
      slug: 'camisa-m-c-0tb-103188837',
      skuId: '6337737',
      livePrice: { price: 2234.76, listPrice: 2629.13 },
    });
  });
});

describe('after a client-side navigation (stale __STATE__)', () => {
  it('never uses the previous product: falls back to the URL when nothing on the page matches', () => {
    const stalePage = loadPage(PAGES.simanHappy);
    const url = new URL(`${SIMAN}/certificado-de-regalo-ni-1/p`);
    expect(readVtexSelection(stalePage, url)).toEqual({ slug: 'certificado-de-regalo-ni-1', skuId: null });
  });

  it('still honours ?skuId= without a live price', () => {
    const stalePage = loadPage(PAGES.simanHappy);
    const url = new URL(`${SIMAN}/camisa-m-c-0tb-103188837/p?skuId=6337738`);
    expect(readVtexSelection(stalePage, url)).toEqual({ slug: 'camisa-m-c-0tb-103188837', skuId: '6337738' });
  });

  it('uses JSON-LD once the store has re-rendered it for the new product', () => {
    const page = loadPage(PAGES.sinsaCemento);
    const script = [...page.querySelectorAll('script[type="application/ld+json"]')].find((node) =>
      node.textContent?.includes('"Product"'),
    )!;
    script.textContent = JSON.stringify({
      '@type': 'Product',
      '@id': `${SINSA}/concremaster-drytec-3000psi-425-kg-152382263/p`,
      sku: '000152382263',
    });
    const url = new URL(`${SINSA}/concremaster-drytec-3000psi-425-kg-152382263/p`);
    expect(readVtexSelection(page, url)).toEqual({ slug: 'concremaster-drytec-3000psi-425-kg-152382263', skuId: '152382263' });
  });
});

describe('JSON-LD fallback', () => {
  it('uses the JSON-LD SKU without leading zeros when __STATE__ is missing', () => {
    const page = loadPage(PAGES.sinsaCemento);
    page.querySelector('template[data-varname="__STATE__"]')!.remove();
    const url = new URL(`${SINSA}/cemento-gris-canal-425kgs-100397771/p`);
    expect(readVtexSelection(page, url)).toEqual({ slug: 'cemento-gris-canal-425kgs-100397771', skuId: '100397771' });
  });

  it('lets the Worker resolve the URL when neither source is usable', () => {
    const page = new DOMParser().parseFromString('<html><body></body></html>', 'text/html');
    const url = new URL(`${SINSA}/cemento-gris-canal-425kgs-100397771/p`);
    expect(readVtexSelection(page, url)).toEqual({ slug: 'cemento-gris-canal-425kgs-100397771', skuId: null });
  });
});

describe('findAnchor', () => {
  it.each([PAGES.sinsaCemento, PAGES.sinsaTaladro, PAGES.sinsaMandril])(
    'SINSA %s: the gallery block of the left column, which contains the gallery',
    (page) => {
      const anchor = sinsaAdapter.findAnchor(loadPage(page));
      expect(anchor?.classList.contains('vtex-flex-layout-0-x-flexColChild--pdp-gallery-column')).toBe(true);
      expect(anchor?.querySelector('.vtex-store-components-3-x-productImagesContainer')).not.toBeNull();
    },
  );

  it.each([PAGES.simanHappy, PAGES.simanCamisa, PAGES.simanCamisaHombre])('Simán %s: the gallery container', (page) => {
    const anchor = simanAdapter.findAnchor(loadPage(page));
    expect(anchor?.classList.contains('vtex-store-components-3-x-productImagesContainer--product-images-pdp')).toBe(true);
  });

  it('a store without extension settings uses the generic VTEX gallery container', () => {
    const bare = { ...STORES[1], key: 'demo_sv', gallery: null, anchor_closest: null } as unknown as (typeof STORES)[number];
    const anchor = vtexAdapterFor(bare).findAnchor(loadPage(PAGES.simanHappy));
    expect(anchor?.classList.contains('vtex-store-components-3-x-productImagesContainer')).toBe(true);
  });

  it('returns null when there is no gallery', () => {
    const page = new DOMParser().parseFromString('<html><body><main></main></body></html>', 'text/html');
    expect(sinsaAdapter.findAnchor(page)).toBeNull();
    expect(simanAdapter.findAnchor(page)).toBeNull();
  });
});
