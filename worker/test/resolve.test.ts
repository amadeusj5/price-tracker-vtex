import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/errors';
import { canonicalSkuId, historyCacheKey, parseHistoryQuery, resolveProductUrl } from '../src/resolve';

function errorOf(action: () => unknown): ApiError {
  try {
    action();
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected an ApiError');
}

describe('resolveProductUrl', () => {
  it('resolves a Simán URL with skuId', () => {
    expect(resolveProductUrl('https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926')).toEqual({
      storeKey: 'siman_ni',
      slug: 'frag-happy-w-100ml-421786',
      skuId: '2003926',
    });
  });

  it('resolves both SINSA hosts, a trailing /p/ and ignores utm params and the fragment', () => {
    const expected = { storeKey: 'sinsa_ni', slug: 'cemento-gris-canal-425kgs-100397771', skuId: null };
    expect(resolveProductUrl('https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p')).toEqual(expected);
    expect(resolveProductUrl('https://sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p/?utm_source=x#fotos')).toEqual(expected);
  });

  it('decodes and lowercases the slug', () => {
    expect(resolveProductUrl('https://ni.siman.com/Blusa-Ni%C3%B1a-123/p').slug).toBe('blusa-niña-123');
  });

  it('strips leading zeros from skuId and ignores a malformed one', () => {
    expect(resolveProductUrl('https://ni.siman.com/x/p?skuId=02003940').skuId).toBe('2003940');
    expect(resolveProductUrl('https://ni.siman.com/x/p?skuId=abc').skuId).toBeNull();
    expect(resolveProductUrl('https://ni.siman.com/x/p?skuId=123456789012345678901').skuId).toBeNull();
  });

  it('rejects non-https URLs and unparseable input as invalid_params', () => {
    expect(errorOf(() => resolveProductUrl('http://ni.siman.com/x/p')).code).toBe('invalid_params');
    expect(errorOf(() => resolveProductUrl('ni.siman.com/x/p')).code).toBe('invalid_params');
  });

  it('rejects an unknown host as unsupported_store', () => {
    const error = errorOf(() => resolveProductUrl('https://www.amazon.com/foo/p'));
    expect(error.status).toBe(400);
    expect(error.code).toBe('unsupported_store');
  });

  it('rejects a path that is not a product page', () => {
    for (const url of ['https://ni.siman.com/mujer/blusas', 'https://ni.siman.com/p', 'https://ni.siman.com/']) {
      const error = errorOf(() => resolveProductUrl(url));
      expect(error.code).toBe('invalid_params');
      expect(error.message).toBe('La URL no es de una página de producto');
    }
  });
});

describe('parseHistoryQuery', () => {
  const parse = (query: string) => parseHistoryQuery(new URLSearchParams(query));

  it('accepts store + sku and canonicalizes the sku', () => {
    const query = parse('store=sinsa_ni&sku=000100397771');
    expect(query).toMatchObject({ kind: 'sku', skuId: '100397771' });
    expect(query.store.key).toBe('sinsa_ni');
  });

  it('rejects missing params, both forms at once and a malformed sku', () => {
    for (const query of ['', 'store=sinsa_ni', 'sku=1', 'url=x&store=sinsa_ni', 'url=x&sku=1', 'store=sinsa_ni&sku=12a', 'store=sinsa_ni&sku=123456789012345678901']) {
      expect(errorOf(() => parse(query)).code, query).toBe('invalid_params');
    }
  });

  it('rejects an unknown store key', () => {
    expect(errorOf(() => parse('store=walmart_ni&sku=1')).code).toBe('unsupported_store');
  });
});

describe('canonicalSkuId', () => {
  it('keeps a single zero and rejects non-digits', () => {
    expect(canonicalSkuId('000')).toBe('0');
    expect(canonicalSkuId('-1')).toBeNull();
  });
});

describe('historyCacheKey', () => {
  const keyFor = (productUrl: string) =>
    historyCacheKey('https://api.test', parseHistoryQuery(new URLSearchParams({ url: productUrl })));

  it('ignores utm params, fragments and the www/non-www host', () => {
    const base = keyFor('https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p');
    expect(keyFor('https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p?utm_source=x&utm_medium=y')).toBe(base);
    expect(keyFor('https://sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p/#top')).toBe(base);
  });

  it('keeps the skuId, so each variant has its own entry', () => {
    const withSku = keyFor('https://ni.siman.com/frag-happy-w-100ml-421786/p?utm_source=x&skuId=2003926');
    expect(withSku).toBe(keyFor('https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926'));
    expect(withSku).not.toBe(keyFor('https://ni.siman.com/frag-happy-w-100ml-421786/p'));
  });

  it('orders store and sku params', () => {
    const a = historyCacheKey('https://api.test', parseHistoryQuery(new URLSearchParams('store=sinsa_ni&sku=1')));
    const b = historyCacheKey('https://api.test', parseHistoryQuery(new URLSearchParams('sku=1&store=sinsa_ni&utm_source=x')));
    expect(a).toBe(b);
  });
});
