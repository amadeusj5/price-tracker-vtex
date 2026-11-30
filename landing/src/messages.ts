import type { FetchFailure } from './api';
import type { ParseError } from './parse-url';

export const MESSAGES: Record<ParseError | FetchFailure, string> = {
  empty: 'Pega el enlace de un producto de SINSA o Simán',
  not_url: 'Eso no parece un enlace',
  unsupported_store: 'Por ahora solo funciona con sinsa.com.ni y ni.siman.com',
  not_product: 'Abre la página del producto y copia ese enlace',
  not_tracked_yet: 'Todavía no tenemos historial de este producto',
  unavailable: 'No pudimos cargar el historial. Intenta de nuevo',
};

export const SHARE_COPIED = 'Enlace copiado';
export const SHARE_FAILED = 'No pudimos copiar el enlace';
export const PASTE_FAILED = 'No pudimos leer el portapapeles. Pega el enlace a mano';
