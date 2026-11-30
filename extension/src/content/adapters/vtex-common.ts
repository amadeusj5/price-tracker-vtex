import type { StoreKey } from '../../stores.generated';
import type { Selection, StoreAdapter } from './types';

const SKU_PATTERN = /^\d{1,20}$/;
const PRODUCT_PATH = /\/p\/?$/;

type VtexState = Record<string, Record<string, unknown>>;

/** Generic VTEX gallery container; store adapters try their themed variant first. */
export const VTEX_GALLERY_SELECTOR = '.vtex-store-components-3-x-productImagesContainer';

export function isVtexProductPage(url: URL): boolean {
  return PRODUCT_PATH.test(url.pathname) && productSlug(url) !== '';
}

/** The VTEX linkText: the path without the leading "/" and the trailing "/p". */
export function productSlug(url: URL): string {
  const path = url.pathname.replace(PRODUCT_PATH, '').replace(/^\/+/, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Canonical SKU: digits only, without the leading zeros JSON-LD adds (00 §7). */
export function normalizeSku(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const trimmed = String(raw).trim().replace(/^0+(?=\d)/, '');
  return SKU_PATTERN.test(trimmed) ? trimmed : null;
}

export function readStateTemplate(doc: Document): VtexState | null {
  const template = doc.querySelector<HTMLTemplateElement>('template[data-varname="__STATE__"]');
  if (!template) return null;
  const text = template.content?.textContent || template.textContent || '';
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as VtexState) : null;
  } catch {
    return null;
  }
}

/**
 * __STATE__ is only written by the server: after a client-side navigation it still describes the first
 * product (verified 2026-11-30), so it is only used when its "Product:{slug}" key matches the current URL.
 */
export function selectionFromState(state: VtexState, slug: string, skuId: string | null): Selection | null {
  const productKey = `Product:${slug}`;
  if (!state[productKey]) return null;

  const items: { key: string; itemId: string }[] = [];
  for (let index = 0; state[`${productKey}.items.${index}`]; index++) {
    const key = `${productKey}.items.${index}`;
    const itemId = normalizeSku(state[key].itemId);
    if (itemId) items.push({ key, itemId });
  }
  if (items.length === 0) return null;

  const item = skuId ? items.find((candidate) => candidate.itemId === skuId) : items[0];
  if (!item) return { slug, skuId };

  const offer = commercialOffer(state, item.key);
  const price = Number(offer?.Price);
  const listPrice = Number(offer?.ListPrice);
  const hasPrice = Number.isFinite(price) && price > 0 && Number.isFinite(listPrice) && listPrice > 0;
  if (!hasPrice) return { slug, skuId: item.itemId };
  return { slug, skuId: item.itemId, livePrice: { price, listPrice } };
}

// The offer lives under "$Product:{slug}.items.{i}.sellers.0.commertialOffer" (note the "$"), linked from
// the seller entry by an { id } reference.
function commercialOffer(state: VtexState, itemKey: string): Record<string, unknown> | undefined {
  const sellerKey = `${itemKey}.sellers.0`;
  const reference = state[sellerKey]?.commertialOffer as { id?: string } | undefined;
  const candidates = [reference?.id, `$${sellerKey}.commertialOffer`, `${sellerKey}.commertialOffer`];
  for (const key of candidates) {
    if (key && state[key]) return state[key];
  }
  return undefined;
}

/**
 * JSON-LD is re-rendered on client-side navigation, but not on every page type (verified 2026-11-30: it can
 * keep the previous product), so it is only trusted when its "@id" points at the current product URL.
 */
export function selectionFromJsonLd(doc: Document, slug: string): Selection | null {
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data: Record<string, unknown> | null;
    try {
      data = JSON.parse(script.textContent ?? '') as Record<string, unknown> | null;
    } catch {
      continue;
    }
    if (!data || data['@type'] !== 'Product') continue;
    const id = typeof data['@id'] === 'string' ? data['@id'] : null;
    if (!id || !idMatchesSlug(id, slug)) continue;
    const skuId = normalizeSku(data.sku);
    if (skuId) return { slug, skuId };
  }
  return null;
}

function idMatchesSlug(id: string, slug: string): boolean {
  try {
    return productSlug(new URL(id)) === slug;
  } catch {
    return false;
  }
}

/** Order from doc 03 B.5: ?skuId → __STATE__ → JSON-LD → let the Worker resolve the URL. */
export function readVtexSelection(doc: Document, url: URL): Selection | null {
  if (!isVtexProductPage(url)) return null;
  const slug = productSlug(url);
  const urlSku = normalizeSku(url.searchParams.get('skuId'));

  const state = readStateTemplate(doc);
  const fromState = state ? selectionFromState(state, slug, urlSku) : null;
  if (fromState) return fromState;
  if (urlSku) return { slug, skuId: urlSku };

  return selectionFromJsonLd(doc, slug) ?? { slug, skuId: null };
}

export type AnchorFinder = (doc: Document) => Element | null;

/** First element matching any selector, in order of preference. */
export function firstMatch(doc: Document, selectors: readonly string[]): Element | null {
  for (const selector of selectors) {
    const element = doc.querySelector(selector);
    if (element) return element;
  }
  return null;
}

export function createVtexAdapter(storeKey: StoreKey, findAnchor: AnchorFinder): StoreAdapter {
  return {
    storeKey,
    isProductPage: isVtexProductPage,
    readSelection: readVtexSelection,
    findAnchor,
  };
}
