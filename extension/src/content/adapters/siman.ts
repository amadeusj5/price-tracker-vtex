import { createVtexAdapter, firstMatch, VTEX_GALLERY_SELECTOR } from './vtex-common';

const GALLERY_SELECTORS = ['.vtex-store-components-3-x-productImagesContainer--product-images-pdp', VTEX_GALLERY_SELECTOR];

// Verified 2026-11-30 on a perfume (sizes) and two shirts (size + colour), and after client-side navigation:
// one gallery container per page, inside a block wrapper, so the widget goes right after it.
export const simanAdapter = createVtexAdapter('siman_ni', (doc) => firstMatch(doc, GALLERY_SELECTORS));
