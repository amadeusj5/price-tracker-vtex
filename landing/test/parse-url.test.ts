import { describe, expect, it } from 'vitest';
import { extractUrl, parseProductUrl, variantUrl } from '../src/parse-url';

const SINSA = 'https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p';
const SIMAN_50 = 'https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926';

describe('parseProductUrl', () => {
  it('accepts a SINSA product URL', () => {
    expect(parseProductUrl(SINSA)).toEqual({ ok: true, storeKey: 'sinsa_ni', url: SINSA });
  });

  it('accepts the bare sinsa.com.ni host', () => {
    const result = parseProductUrl('https://sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p');
    expect(result).toMatchObject({ ok: true, storeKey: 'sinsa_ni' });
  });

  it('keeps the Simán skuId', () => {
    expect(parseProductUrl(SIMAN_50)).toEqual({ ok: true, storeKey: 'siman_ni', url: SIMAN_50 });
  });

  it('trims surrounding whitespace', () => {
    expect(parseProductUrl(`  \n${SINSA}\t `)).toMatchObject({ ok: true, url: SINSA });
  });

  it('extracts the first https URL from surrounding text', () => {
    const text = `Mira esto ${SIMAN_50} está barato`;
    expect(parseProductUrl(text)).toEqual({ ok: true, storeKey: 'siman_ni', url: SIMAN_50 });
  });

  it('drops trailing punctuation glued to the URL', () => {
    expect(parseProductUrl(`¿Viste esto? ${SINSA}, ¡está bien!`)).toMatchObject({ ok: true, url: SINSA });
    expect(parseProductUrl(`(${SINSA})`)).toMatchObject({ ok: true, url: SINSA });
  });

  it('accepts a trailing slash after /p', () => {
    const result = parseProductUrl('https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p/');
    expect(result).toMatchObject({ ok: true, url: 'https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p/' });
  });

  it('removes utm parameters and fragments, keeping only skuId', () => {
    const result = parseProductUrl(`${SIMAN_50}&utm_source=whatsapp#reviews`);
    expect(result).toMatchObject({ ok: true, url: SIMAN_50 });
  });

  it('strips leading zeros from skuId and ignores an invalid one', () => {
    expect(parseProductUrl('https://ni.siman.com/x/p?skuId=02003926')).toMatchObject({
      url: 'https://ni.siman.com/x/p?skuId=2003926',
    });
    expect(parseProductUrl('https://ni.siman.com/x/p?skuId=abc')).toMatchObject({
      ok: true,
      url: 'https://ni.siman.com/x/p',
    });
  });

  it('treats the host case-insensitively', () => {
    expect(parseProductUrl('https://WWW.SINSA.COM.NI/cemento-gris-canal-425kgs-100397771/p')).toMatchObject({
      ok: true,
      storeKey: 'sinsa_ni',
    });
  });

  it('reports empty input', () => {
    expect(parseProductUrl('')).toEqual({ ok: false, error: 'empty' });
    expect(parseProductUrl('   ')).toEqual({ ok: false, error: 'empty' });
  });

  it('reports text without an https URL as not a link', () => {
    expect(parseProductUrl('cemento gris')).toEqual({ ok: false, error: 'not_url' });
    expect(parseProductUrl('www.sinsa.com.ni/cemento/p')).toEqual({ ok: false, error: 'not_url' });
    expect(parseProductUrl('http://www.sinsa.com.ni/cemento/p')).toEqual({ ok: false, error: 'not_url' });
  });

  it('reports unsupported stores, including look-alike hosts', () => {
    expect(parseProductUrl('https://www.amazon.com/dp/B000/p')).toEqual({ ok: false, error: 'unsupported_store' });
    expect(parseProductUrl('https://sinsa.com.ni.evil.com/x/p')).toEqual({ ok: false, error: 'unsupported_store' });
    expect(parseProductUrl('https://cr.siman.com/x/p')).toEqual({ ok: false, error: 'unsupported_store' });
  });

  it('reports non-product pages of a supported store', () => {
    expect(parseProductUrl('https://www.sinsa.com.ni/')).toEqual({ ok: false, error: 'not_product' });
    expect(parseProductUrl('https://ni.siman.com/mujer/blusas')).toEqual({ ok: false, error: 'not_product' });
    expect(parseProductUrl('https://www.sinsa.com.ni/cemento/pp')).toEqual({ ok: false, error: 'not_product' });
  });
});

describe('extractUrl', () => {
  it('returns null when there is no https URL', () => {
    expect(extractUrl('hola')).toBeNull();
  });
});

describe('variantUrl', () => {
  it('replaces any query with the selected skuId', () => {
    expect(variantUrl('https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=1', '2003926')).toBe(SIMAN_50);
  });
});
