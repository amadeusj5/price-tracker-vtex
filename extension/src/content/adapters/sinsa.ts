import { createVtexAdapter, firstMatch, VTEX_GALLERY_SELECTOR } from './vtex-common';

const GALLERY_SELECTORS = ['.vtex-store-components-3-x-productImagesContainer--image-pdp', VTEX_GALLERY_SELECTOR];
const GALLERY_COLUMN_CHILD = '.vtex-flex-layout-0-x-flexColChild--pdp-gallery-column';

// Verified 2026-11-30 on cement, drill and chuck pages, and after client-side navigation. The gallery sits in
// a flex row (the widget would end up beside the photo), so the widget goes after the gallery's block inside
// the left column; that block is the "pdp-gallery-column" flexColChild that contains the gallery.
export const sinsaAdapter = createVtexAdapter('sinsa_ni', (doc) => {
  const gallery = firstMatch(doc, GALLERY_SELECTORS);
  if (!gallery) return null;
  return gallery.closest(GALLERY_COLUMN_CHILD) ?? gallery;
});
