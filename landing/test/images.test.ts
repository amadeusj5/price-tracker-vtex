import { describe, expect, it } from 'vitest';
import { thumbnailUrl } from '../src/images';

describe('thumbnailUrl', () => {
  it('asks VTEX for a 240 px copy and keeps the version query', () => {
    expect(thumbnailUrl('https://b2csinsa.vteximg.com.br/arquivos/ids/1031134/100397771-1.jpg?v=6393')).toBe(
      'https://b2csinsa.vteximg.com.br/arquivos/ids/1031134-240-240/100397771-1.jpg?v=6393',
    );
  });

  it('accepts the vtexassets.com image host too', () => {
    expect(thumbnailUrl('https://siman.vtexassets.com/arquivos/ids/5028041/a.jpg')).toBe(
      'https://siman.vtexassets.com/arquivos/ids/5028041-240-240/a.jpg',
    );
  });

  it('rejects other hosts, plain http and garbage, which the CSP would block anyway', () => {
    expect(thumbnailUrl('https://evil.test/arquivos/ids/1/a.jpg')).toBeNull();
    expect(thumbnailUrl('https://vteximg.com.br.evil.test/a.jpg')).toBeNull();
    expect(thumbnailUrl('http://siman.vteximg.com.br/arquivos/ids/1/a.jpg')).toBeNull();
    expect(thumbnailUrl('not a url')).toBeNull();
  });
});
