-- Up to 3 photo URLs per SKU, from the store's VTEX catalog (docs/base-de-datos.md).
ALTER TABLE skus ADD COLUMN IF NOT EXISTS image_urls TEXT[] NOT NULL DEFAULT '{}';
