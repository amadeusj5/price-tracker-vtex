import { HOST_TO_STORE, STORES, type StoreConfig } from './stores.generated';

export type { StoreConfig };

export function storeByKey(key: string): StoreConfig | undefined {
  return STORES.find((store) => store.key === key);
}

export function storeByHost(host: string): StoreConfig | undefined {
  const key = HOST_TO_STORE[host];
  return key === undefined ? undefined : storeByKey(key);
}

export function allStores(): readonly StoreConfig[] {
  return STORES;
}
