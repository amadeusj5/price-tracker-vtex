import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURES = join(__dirname, 'fixtures');

/** Parses a saved store page into its own Document (the test DOM's global document stays untouched). */
export function loadPage(name: string): Document {
  const html = readFileSync(join(FIXTURES, `${name}.html`), 'utf8');
  return new DOMParser().parseFromString(html, 'text/html');
}

export const PAGES = {
  sinsaCemento: 'sinsa-cemento-gris-canal-425kgs-100397771',
  sinsaTaladro: 'sinsa-taladro-percutor-electrico-milwaukee12680w-100804452',
  sinsaMandril: 'sinsa-mandril-para-taladro-dewalt12-100775233',
  simanHappy: 'siman-frag-happy-w-100ml-421786',
  simanCamisa: 'siman-camisa-clasica-de-manga-larga-para-mujer-105334637',
  simanCamisaHombre: 'siman-camisa-m-c-0tb-103188837',
} as const;
