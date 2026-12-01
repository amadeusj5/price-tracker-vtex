# Extensión de Chrome

Extensión Manifest V3 en `extension/`. En las páginas de producto de las tiendas de `config/stores.yaml` inserta el widget de historial debajo de la galería de fotos. Funciona en Chrome de escritorio y se instala sin empaquetar.

No pide cuentas ni guarda datos personales. Solo llama al Worker y guarda las respuestas en `chrome.storage.session`, que se borra al cerrar el navegador.

| Archivo | Qué hace |
|---|---|
| `src/content/index.ts` | Arranca el controlador y vigila la URL |
| `src/content/controller.ts` | Un widget por página de producto; descarta respuestas de una página que ya se dejó |
| `src/content/navigation.ts` | Detecta cambios de URL sin recarga |
| `src/content/anchor.ts` | Coloca `#ptni-root` debajo de la galería o en un panel flotante |
| `src/content/adapters/` | Lectura del producto y la variante, y selectores por tienda |
| `src/background/` | Llamada al Worker, caché de sesión y modo de datos de ejemplo |
| `scripts/build.mjs` | Build y `manifest.json` |

## Manifest

`scripts/build.mjs` genera `dist/manifest.json`:

- `name` y `description` salen de `config/site.yaml`.
- `content_scripts.matches` y `host_permissions` salen de los `hosts` de `config/stores.yaml`.
- `host_permissions` incluye además el origen de `API_BASE_URL`.
- Único permiso: `storage`.

## Cómo identifica el producto

Un adaptador VTEX genérico (`adapters/index.ts` y `vtex-common.ts`), configurado por tienda con su bloque `extension` de `stores.yaml`. Una página es de producto si su ruta termina en `/p`. El SKU se toma en este orden:

1. **`?skuId=` de la URL.** Simán lo cambia al elegir otra variante.
2. **`__STATE__`** (`<template data-varname="__STATE__">`): claves `Product:{slug}` y `Product:{slug}.items.{i}`, con la oferta en `$Product:{slug}.items.{i}.sellers.0.commertialOffer` (enlazada por un `{ id }`). Sin `skuId` se usa `items.0`. De aquí sale también el precio en vivo (`livePrice`).
3. **JSON-LD** (`script[type="application/ld+json"]`, `@type: "Product"`): su `sku` trae ceros a la izquierda y se normaliza.
4. **Si nada sirve:** se manda solo la URL y el Worker resuelve el SKU por slug.

Las tiendas cambian de producto sin recargar la página, y en ese caso `__STATE__` se queda con el producto de la carga inicial. JSON-LD a veces también. Por eso `__STATE__` solo se usa si tiene la clave `Product:{slug de la URL actual}`, y JSON-LD solo si su `@id` apunta a la URL actual. Tras una navegación interna normalmente no hay `livePrice`.

## Navegación sin recarga

El content script corre en un mundo aislado y no ve los `history.pushState` de la página. Por eso:

- revisa `location.href` cada 250 ms, con un *debounce* de 300 ms;
- un `MutationObserver` vuelve a insertar el widget si la tienda lo borra al redibujar.

Si la nueva URL es otra página de producto, vuelve a leer la selección y actualiza el widget; si no lo es, lo quita.

## Dónde va el widget

Se inserta un `<div id="ptni-root">` y se monta el widget ahí: justo después de la galería (`extension.gallery`, o el genérico `.vtex-store-components-3-x-productImagesContainer`), o después del ancestro `extension.anchor_closest` si está configurado.

| Tienda | `extension.gallery` | `extension.anchor_closest` |
|---|---|---|
| SINSA | `.vtex-store-components-3-x-productImagesContainer--image-pdp` | `.vtex-flex-layout-0-x-flexColChild--pdp-gallery-column`: la galería está en una fila flex y, justo después de ella, el widget quedaría al lado de la foto |
| Simán | `.vtex-store-components-3-x-productImagesContainer--product-images-pdp` | — |

Si la galería no aparece en 5 s, el widget se muestra en un panel flotante colapsable en la esquina inferior derecha.

## Service worker

- Recibe `{ type: 'history', url, storeKey, skuId }` del content script.
- Llama a `GET {API_BASE_URL}/v1/history`: con `?store=&sku=` si hay `skuId`, o con `?url=` si no.
- Guarda las respuestas en `chrome.storage.session`: 1 h los 200 y 10 min los 404. Timeout de 8 s.

| Situación | Qué se ve |
|---|---|
| Esperando la respuesta | Esqueleto de carga |
| 200 | El widget completo |
| 404 `not_tracked_yet` | "Todavía no tenemos historial de este producto", con el precio leído de la página |
| Error de red o 5xx | "No pudimos cargar el historial" y el botón "Reintentar" |
| No es página de producto | Nada |

## Construir e instalar

```sh
API_BASE_URL=https://api.price-tracker-ni.workers.dev npm run build -w @price-tracker-vtex/extension
```

Sin `API_BASE_URL` se usa `http://localhost:8787` (`wrangler dev`). El build genera `extension/dist/`.

1. Abre `chrome://extensions` y activa **Modo de desarrollador**.
2. **Cargar descomprimida** → elige `extension/dist`.
3. Abre un producto, por ejemplo `https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p`.

Después de cada build, pulsa recargar en la tarjeta de la extensión y recarga la pestaña de la tienda.

**Datos de ejemplo:** `npm run build:mock -w @price-tracker-vtex/extension` responde con los fixtures del widget sin llamar al Worker. Solo los productos con fixture (el cemento `100397771`, el perfume Clinique Happy) muestran historial.

## Tests

```sh
npm test -w @price-tracker-vtex/extension         # adaptadores, caché, navegación y colocación
npm run typecheck -w @price-tracker-vtex/extension
```

Los adaptadores se prueban contra páginas reales de 3 productos por tienda, recortadas a lo que leen (`extension/test/fixtures/`).

E2E contra las tiendas en vivo (abre unas 26 páginas; bloquea imágenes y fuentes):

```sh
npm run build:mock -w @price-tracker-vtex/extension
npx playwright install chromium     # una vez
npm run e2e -w @price-tracker-vtex/extension
```

Necesita un Chromium que acepte `--load-extension` (el de Playwright o Chrome for Testing). `PTNI_CHROMIUM=/ruta` usa otro ejecutable y `PTNI_HEADED=1` muestra la ventana. Las capturas quedan en `tmp/e2e/`.
