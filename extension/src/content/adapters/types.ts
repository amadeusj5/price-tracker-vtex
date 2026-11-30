import type { StoreKey } from '../../stores.generated';

export interface StoreAdapter {
  storeKey: StoreKey;
  /** The path ends in /p. */
  isProductPage(url: URL): boolean;
  readSelection(doc: Document, url: URL): Selection | null;
  /** Where the widget goes; null → floating panel. */
  findAnchor(doc: Document): Element | null;
}

export interface Selection {
  slug: string;
  /** null → let the Worker resolve the SKU from the URL. */
  skuId: string | null;
  livePrice?: { price: number; listPrice: number };
}
