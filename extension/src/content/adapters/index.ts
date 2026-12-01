import { HOST_TO_STORE, STORES, type StoreConfig } from '../../stores.generated';
import type { StoreAdapter } from './types';
import { createVtexAdapter, firstMatch, VTEX_GALLERY_SELECTOR } from './vtex-common';

const adapters = new Map<string, StoreAdapter>();

/**
 * Where the widget goes, from the store's `extension` settings in config/stores.yaml: right after its gallery,
 * or after the gallery's `anchor_closest` ancestor when the gallery sits in a flex row. Stores without
 * settings use VTEX's generic gallery container.
 */
export function vtexAdapterFor(store: StoreConfig): StoreAdapter {
  const gallerySelectors = store.gallery ? [store.gallery, VTEX_GALLERY_SELECTOR] : [VTEX_GALLERY_SELECTOR];
  const anchorClosest: string | null = store.anchor_closest;
  return createVtexAdapter(store.key, (doc) => {
    const gallery = firstMatch(doc, gallerySelectors);
    if (!gallery) return null;
    return (anchorClosest && gallery.closest(anchorClosest)) || gallery;
  });
}

export function adapterForHost(host: string): StoreAdapter | null {
  const storeKey = HOST_TO_STORE[host];
  if (!storeKey) return null;
  const store = STORES.find((candidate) => candidate.key === storeKey);
  if (!store || store.platform !== 'vtex') return null;
  let adapter = adapters.get(store.key);
  if (!adapter) {
    adapter = vtexAdapterFor(store);
    adapters.set(store.key, adapter);
  }
  return adapter;
}
