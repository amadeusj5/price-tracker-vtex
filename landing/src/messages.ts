import type { FetchFailure } from './api';
import type { ParseError } from './parse-url';
import { STORES } from './stores.generated';

/** "A", "A o B", "A, B o C" (Spanish list with the given conjunction). */
export function joinList(items: readonly string[], conjunction: string): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${conjunction} ${items[items.length - 1]}`;
}

const storeNames = joinList(
  STORES.map((store) => store.name),
  'o',
);
// The main host of each store, without "www." ("sinsa.com.ni", "ni.siman.com").
const storeHosts = joinList(
  STORES.map((store) => store.hosts[0].replace(/^www\./, '')),
  'y',
);

export const MESSAGES: Record<ParseError | FetchFailure, string> = {
  empty: `Pega el enlace de un producto de ${storeNames}`,
  not_url: 'Eso no parece un enlace',
  unsupported_store: `Por ahora solo funciona con ${storeHosts}`,
  not_product: 'Abre la página del producto y copia ese enlace',
  not_tracked_yet: 'Todavía no tenemos historial de este producto',
  unavailable: 'No pudimos cargar el historial. Intenta de nuevo',
};

export const SHARE_COPIED = 'Enlace copiado';
export const SHARE_FAILED = 'No pudimos copiar el enlace';
export const PASTE_FAILED = 'No pudimos leer el portapapeles. Pega el enlace a mano';
