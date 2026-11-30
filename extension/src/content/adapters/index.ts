import { HOST_TO_STORE, STORES, type StoreKey } from '../../stores.generated';
import { simanAdapter } from './siman';
import { sinsaAdapter } from './sinsa';
import type { StoreAdapter } from './types';
import { createVtexAdapter, firstMatch, VTEX_GALLERY_SELECTOR } from './vtex-common';

const THEMED_ADAPTERS: Partial<Record<StoreKey, StoreAdapter>> = {
  sinsa_ni: sinsaAdapter,
  siman_ni: simanAdapter,
};

/** A VTEX store added to config/stores.yaml works with the generic adapter until it gets a themed one. */
export function adapterForHost(host: string): StoreAdapter | null {
  const storeKey = HOST_TO_STORE[host];
  if (!storeKey) return null;
  const themed = THEMED_ADAPTERS[storeKey];
  if (themed) return themed;
  const store = STORES.find((candidate) => candidate.key === storeKey);
  return store?.platform === 'vtex' ? createVtexAdapter(storeKey, (doc) => firstMatch(doc, [VTEX_GALLERY_SELECTOR])) : null;
}
