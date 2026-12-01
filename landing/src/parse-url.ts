// Client-side mirror of the Worker's URL rules (docs/api.md), for instant feedback before any request.
import { HOST_TO_STORE, type StoreKey } from './stores.generated';

export type ParseError = 'empty' | 'not_url' | 'unsupported_store' | 'not_product';

export type ParseResult =
  | { ok: true; storeKey: StoreKey; url: string }
  | { ok: false; error: ParseError };

const FIRST_HTTPS_URL = /https:\/\/[^\s<>"'`]+/i;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}»”’]+$/;
const PRODUCT_PATH = /\/p\/?$/;
const SKU_ID = /^\d{1,20}$/;

export function extractUrl(text: string): string | null {
  const match = text.match(FIRST_HTTPS_URL);
  if (!match) return null;
  return match[0].replace(TRAILING_PUNCTUATION, '');
}

export function parseProductUrl(input: string): ParseResult {
  const text = input.trim();
  if (text === '') return { ok: false, error: 'empty' };

  const candidate = extractUrl(text);
  if (candidate === null) return { ok: false, error: 'not_url' };

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'not_url' };
  }

  const storeKey = HOST_TO_STORE[parsed.hostname];
  if (storeKey === undefined) return { ok: false, error: 'unsupported_store' };

  if (!PRODUCT_PATH.test(parsed.pathname)) return { ok: false, error: 'not_product' };

  return { ok: true, storeKey, url: canonicalUrl(parsed) };
}

// Keeps only what the Worker uses (host, path, skuId), so share links and cache keys stay stable
// regardless of utm_* parameters or fragments.
function canonicalUrl(parsed: URL): string {
  const canonical = new URL(`https://${parsed.hostname}${parsed.pathname}`);
  const skuId = parsed.searchParams.get('skuId');
  if (skuId !== null && SKU_ID.test(skuId)) {
    canonical.searchParams.set('skuId', skuId.replace(/^0+(?=\d)/, ''));
  }
  return canonical.toString();
}

export function variantUrl(productUrl: string, skuId: string): string {
  const url = new URL(productUrl);
  url.search = '';
  url.hash = '';
  url.searchParams.set('skuId', skuId);
  return url.toString();
}
