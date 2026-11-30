# 03 · Widget compartido y extensión de Chrome

> **Requisito previo:** leer `00-contexto-y-contratos.md`, sobre todo §6 (hechos verificados), §10 (API) y §11 (contrato del widget). Este agente es dueño de `packages/widget/` y `extension/`.
> **Orden:** primero el widget, porque la landing (agente 04) también lo usa. Publica una versión usable cuanto antes, aunque sea con datos de prueba.

---

## Parte A · `packages/widget`

### A.1 Stack
- TypeScript, sin framework (DOM puro), empaquetado con **Vite** en modo librería (ESM + IIFE).
- Gráfica con **uPlot**, usando `paths: uPlot.paths.stepped({ align: 1 })` para las series escalonadas.
- Estilos en un string CSS inyectado dentro del **Shadow DOM** (`mode: 'open'`). Nada de estilos globales.
- Tamaño objetivo: **< 80 KB minificado con uPlot incluido**.
- Tests: `vitest` + `happy-dom` para la lógica (rangos, huecos, formato); revisión visual manual con fixtures.

### A.2 API pública
Implementar exactamente `mountWidget(opts)` de 00 §11, con los tipos `HistoryResponse` tomados de 00 §10. Exportarlos en `packages/widget/src/types.ts` para que los usen el Worker y la landing.

### A.3 Comportamiento
| Elemento | Detalle |
|---|---|
| Ancho | 100 % del contenedor; mínimo 320 px y máximo 900 px. Alto de la gráfica: 260 px en escritorio y 200 px en móvil |
| Rangos | 1 mes, 3 meses, 1 año, Todo. Por defecto: 3 meses, o Todo si `tracking_since` es menor a 90 días. Se filtra en el cliente |
| Serie de precio | Línea sólida. Se extiende hasta "ahora" con `current.price` (o `livePrice.price` si se pasó) |
| Serie de precio "antes" | Línea punteada. Ocultarla en los tramos donde es igual al precio |
| Huecos | Partir la serie (`null` en uPlot), sombrear en gris y mostrar la etiqueta "sin datos" |
| Eventos | Bandas verticales tenues, con el nombre del evento en el tooltip |
| Tooltip | Fecha (`America/Managua`, formato `d MMM yyyy`), precio y precio "antes" en C$ |
| Datos clave | Chips neutros de 00 §11: solo hechos, sin colores de bueno/malo ni palabras como "oferta" o "engañoso" |
| Estadísticas | Actual · Mínimo (`min_price_all`) · Máximo (`max_price_all`) · Mediana 90 días (`median_price_90d`, o "—" si es null) |
| Pie | "Rastreando desde {fecha}" · "Actualizado hace {relativo}" · "Último cambio hace {relativo}" |
| Precio en vivo | Si `livePrice` difiere de `current.price`, dibujar el último punto con `livePrice` y mostrar la nota "Precio actual leído de la página" |
| Accesibilidad | Contraste AA, controles navegables con teclado, `aria-label` en la gráfica con un resumen ("Precio actual C$522.57; mínimo C$…") |

### A.4 Fixtures
`packages/widget/fixtures/` con respuestas de ejemplo que cumplan 00 §10. Una con `stats` completos, una con `stats: null`, una con `history_days` < 30, una con `list_price_change_30d` ≥ 0.30, además de: una con huecos, una con 2 variantes y una con un solo punto. Incluir también una página `dev.html` para verlas.

---

## Parte B · `extension/` (Chrome Manifest V3)

### B.1 Stack
TypeScript + Vite (o `@crxjs/vite-plugin`). Se instala **sin empaquetar** en modo desarrollador; no se publica en la Chrome Web Store.

### B.2 `manifest.json`
```json
{
  "manifest_version": 3,
  "name": "Price Tracker NI",
  "version": "0.1.0",
  "description": "Historial de precios de SINSA y Simán Nicaragua",
  "permissions": ["storage"],
  "host_permissions": [
    "https://www.sinsa.com.ni/*",
    "https://ni.siman.com/*",
    "https://price-tracker-ni.<subdominio>.workers.dev/*"
  ],
  "background": { "service_worker": "background.js", "type": "module" },
  "content_scripts": [{
    "matches": ["https://www.sinsa.com.ni/*", "https://ni.siman.com/*"],
    "js": ["content.js"],
    "run_at": "document_idle"
  }],
  "icons": { "128": "icons/128.png" }
}
```
Los `matches` y `host_permissions` se generan desde `config/stores.yaml`; la URL del Worker, desde `API_BASE_URL`.

### B.3 Componentes
```
extension/src/
├── content/
│   ├── index.ts           # detecta la página, observa la navegación y monta el widget
│   ├── navigation.ts      # observa cambios de URL (SPA)
│   ├── adapters/
│   │   ├── types.ts
│   │   ├── vtex-common.ts # leer __STATE__ y JSON-LD
│   │   ├── sinsa.ts
│   │   └── siman.ts
│   └── anchor.ts          # dónde inyectar el widget
├── background/index.ts    # fetch al Worker y caché local
└── stores.generated.ts
```

### B.4 Interfaz del adaptador
```ts
export interface StoreAdapter {
  storeKey: 'sinsa_ni' | 'siman_ni';
  isProductPage(url: URL): boolean;            // la ruta termina en /p
  readSelection(doc: Document, url: URL): Selection | null;
  findAnchor(doc: Document): Element | null;   // dónde va el widget; null → panel flotante
}
export interface Selection {
  slug: string;
  skuId: string | null;                        // null → dejar que el Worker resuelva por URL
  livePrice?: { price: number; listPrice: number };
}
```

### B.5 Cómo identificar el SKU (paso 3 del flujo, verificado el 30 nov 2026)
Seguir este orden:
1. **Parámetro `?skuId=` de la URL** (Simán): si existe, ese es el SKU seleccionado.
2. **`__STATE__` del HTML:**
   ```ts
   const tpl = doc.querySelector('template[data-varname="__STATE__"]') as HTMLTemplateElement | null;
   const state = tpl ? JSON.parse(tpl.content.textContent ?? '{}') : null;
   // Claves verificadas:
   //   "Product:{slug}"                                       → datos del producto
   //   "Product:{slug}.items.{i}"                             → { itemId, name, ... }
   //   "Product:{slug}.items.{i}.sellers.0.commertialOffer"   → { Price, ListPrice, AvailableQuantity, ... }
   ```
   Sin `skuId` en la URL, usar `items.0`. Leer de ahí también el precio en vivo (`livePrice`).
3. **JSON-LD** (`script[type="application/ld+json"]`, `@type: "Product"`) como respaldo: el SKU viene con ceros a la izquierda (`000100397771`), así que hay que quitarlos.
4. **Si nada funciona:** enviar solo la URL y dejar que el Worker resuelva por slug (`skuId = null`).

**Pendiente de verificar:** si el `__STATE__` del HTML se **actualiza** al navegar dentro del sitio sin recargar, o si se queda con el producto de la carga inicial. Verificarlo en ambas tiendas navegando de un producto a otro desde "Productos relacionados".
- **Si se queda viejo:** tras una navegación interna, usar solo los pasos 1 y 4. Comprobar que la clave `Product:{slug}` coincida con el slug de la URL actual antes de usar `__STATE__`; si no coincide, descartarlo.
- Documentar el resultado aquí.

**Resultado (verificado el 2026-11-30 con Chromium + Playwright, navegando por clic dentro del sitio y comprobando que era el mismo documento):**
- **`__STATE__` se queda viejo en las dos tiendas.** Tras ir del cemento a "Concremaster Drytec" en SINSA, y del perfume al certificado de regalo en Simán, el `<template data-varname="__STATE__">` seguía teniendo solo `Product:{slug de la carga inicial}`. Por eso el adaptador solo usa `__STATE__` si existe la clave `Product:{slug de la URL actual}`; si no, lo descarta.
- **JSON-LD sí se re-renderiza, pero no siempre.** En SINSA, tras la navegación, el JSON-LD ya era el del producto nuevo (`sku: 000152382263`). En Simán, al cambiar de variante, su `sku` pasó a `02003926`; pero al ir al certificado de regalo se quedó con el perfume. El JSON-LD trae `@id` con la URL del producto, así que se usa solo si el slug de `@id` coincide con el de la URL actual. Esto añade un paso seguro entre el 3 y el 4, sin cambiar el orden.
- **Corrección a las claves de B.5:** la oferta no está en `"Product:{slug}.items.{i}.sellers.0.commertialOffer"` sino en `"$Product:{slug}.items.{i}.sellers.0.commertialOffer"` (con `$` al inicio), enlazada desde `sellers.0.commertialOffer: { id }`. El adaptador sigue esa referencia.
- Consecuencia: tras una navegación interna no hay `livePrice` (salvo al cambiar de variante en el mismo producto, donde `__STATE__` sigue valiendo). No obliga a cambiar el diseño: con `skuId = null` el Worker resuelve por URL.

### B.6 Navegación sin recarga (SPA)
- Las dos tiendas cambian la URL sin recargar: al cambiar de variante en Simán la URL pasa a `?skuId=2003926`, y al ir a productos relacionados cambia la ruta.
- El content script corre en un "mundo aislado", así que interceptar `history.pushState` desde ahí **no** detecta los cambios que hace la página. Usar:
  - **Sondeo** de `location.href` cada 500 ms (barato y confiable), y
  - un `MutationObserver` sobre `document.body` para volver a inyectar el widget si la página borra el contenedor.
- Ante un cambio de URL:
  - si es otra página de producto → volver a leer la selección (B.5), pedir datos y actualizar el widget;
  - si ya no es una página de producto → `destroy()` del widget.
- Aplicar un *debounce* de 300 ms para no disparar varias veces.
- **Implementado (2026-11-30):** sondeo cada **250 ms** en vez de 500 ms. Con 500 + 300 de *debounce* el peor caso ya eran 800 ms antes de pedir datos, y el cambio de variante debe verse en menos de 1 s. Medido en Simán con datos de ejemplo: 324 ms desde el clic en "50ml" hasta el widget actualizado.

### B.7 Dónde inyectar el widget (`anchor.ts`)
- Objetivo: **justo debajo de la galería de fotos del producto**, como Keepa en Amazon.
- **Selectores a descubrir y verificar en vivo en cada tienda.** VTEX suele usar clases como `vtex-store-components-3-x-productImagesContainer` o `…-carouselGaleryThumbs`, pero cada tienda personaliza su tema. Para cada una:
  1. Abrir 5 productos de categorías distintas.
  2. Elegir un selector estable (preferir clases `vtex-…` antes que clases con hashes).
  3. Registrarlo en el adaptador con un comentario y la fecha de verificación.
- Insertar un `<div id="ptni-root">` **después** del contenedor de la galería (`anchor.after(root)`) y montar ahí el widget.
- **Respaldo:** si el selector no aparece en 5 s, mostrar un **panel flotante** (esquina inferior derecha, colapsable) con el mismo widget.
- Ya verificado: Simán usa `vtex-store-components-3-x-skuSelectorItem--selected` en el selector de variantes. Sirve para confirmar la variante elegida, pero la fuente principal es `?skuId=`.

**Selectores verificados (2026-11-30)** en 3 productos guardados por tienda, 10 más por tienda en el E2E, y tras navegar sin recargar. Hay un solo contenedor de galería por página.

| Tienda | Galería | Dónde va `#ptni-root` | Por qué |
|---|---|---|---|
| SINSA | `.vtex-store-components-3-x-productImagesContainer--image-pdp` (respaldo: sin el modificador) | Después de `.vtex-flex-layout-0-x-flexColChild--pdp-gallery-column`, el que **contiene** la galería (`gallery.closest(...)`) | La galería está dentro de una fila flex: insertado justo después, el widget quedaba al lado de la foto. El `flexColChild` es un bloque dentro de la columna izquierda (flex en columna), así que el widget queda debajo, antes de "Descripción / Especificaciones" |
| Simán | `.vtex-store-components-3-x-productImagesContainer--product-images-pdp` (respaldo: sin el modificador) | Justo después de la galería | Su padre (`siman-m3-custom-2-x-img`) es un bloque: el widget queda debajo de las miniaturas, con el ancho de la columna |

- Una tienda VTEX nueva en `stores.yaml` usa el selector genérico `.vtex-store-components-3-x-productImagesContainer` hasta tener adaptador propio.
- No se probaron las 5 categorías por tienda una por una a mano. El E2E abrió 10 productos por tienda (búsquedas "taladro" y "camisa") y el widget apareció en todos. Falta que una persona lo revise a ojo en más categorías.

### B.8 Service worker (background)
- Recibe del content script `chrome.runtime.sendMessage({ type: 'history', url, storeKey, skuId })`.
- Llama a `GET {API_BASE_URL}/v1/history`:
  - con `?store=&sku=` si hay `skuId`;
  - con `?url=` si no lo hay.
- **Caché local:** `chrome.storage.session`, clave `${storeKey}:${skuId ?? slug}`, TTL de 1 h. Guardar también los 404 por 10 min.
- Timeout de 8 s. Ante un error, devolver `{ error }` para que el widget muestre el estado `error`.
- No guardar datos personales ni historial de navegación. **Sin telemetría.**

### B.9 Estados en la página
| Situación | Qué ve el usuario |
|---|---|
| Esperando la respuesta | Esqueleto de carga del widget |
| 200 | Widget completo |
| 404 `not_tracked_yet` | "Todavía no tenemos historial de este producto", con el precio actual leído de la página |
| Error de red o 5xx | "No pudimos cargar el historial" y botón Reintentar |
| No es página de producto | Nada |

### B.10 Criterios de aceptación
Estado al 2026-11-30. Las pruebas en vivo usaron el build con datos de ejemplo (`build:mock`), porque el Worker todavía no existe. Las tiendas eran reales y el historial venía de los fixtures.
- [x] En `https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p` el widget aparece debajo de la galería en menos de 1.5 s, con el SKU `100397771`. *E2E: 399 ms después de DOMContentLoaded (fixture local; con el Worker real se suma su latencia).*
- [x] En `https://ni.siman.com/frag-happy-w-100ml-421786/p`: muestra el SKU de 100 ml (`2003940`). Al elegir 50 ml, la URL cambia a `?skuId=2003926` y el widget se actualiza en menos de 1 s, sin recargar. *E2E: 324–379 ms desde el clic.*
- [x] Al navegar a un producto relacionado sin recargar, el widget muestra el producto nuevo y nunca el anterior. *SINSA: cemento → Concremaster, en el E2E. Simán: camisa → certificado de regalo, en una corrida aparte. Simán no muestra el carrusel de relacionados a este cliente; se usó un enlace del pie de página que también navega sin recargar. Además, `controller.test.ts` descarta las respuestas que llegan tarde.*
- [x] Si el selector de la galería no existe, aparece el panel flotante. *E2E: página sin galería → panel flotante a los 5.4 s.*
- [x] Los estilos de la tienda no afectan al widget, ni los del widget a la tienda (Shadow DOM). *E2E: en la página no se añade ningún `<style>`, y la tipografía del widget es la del sistema, no la serif de SINSA. `dev.html` tiene un interruptor de "estilos hostiles".*
- [x] No hay errores en la consola en 10 productos de cada tienda. *E2E: 0 errores de la extensión en 10 productos de SINSA y 10 de Simán. En una corrida, 1 de los 10 de Simán no mostró widget: la tienda devolvía una página vacía (0 enlaces), probablemente por la cantidad de visitas seguidas. Falta revisarlo a mano.*
- [x] `README.md` con los pasos para instalar la extensión sin empaquetar y para cambiar `API_BASE_URL` (`extension/README.md`).
- [x] Este documento queda actualizado con los selectores verificados (B.7) y el resultado de `__STATE__` tras navegar sin recargar (B.5).

**Pendiente para una persona:** repetir estas comprobaciones en Chrome de escritorio real con el Worker desplegado (`API_BASE_URL`), revisar a ojo 5 categorías por tienda y comprobar que el widget no tapa nada en ventanas angostas.

### B.11 Pruebas
- Guardar en `extension/test/fixtures/` el HTML real de 3 productos por tienda (incluido uno de Simán con variantes de talla y color, como una camisa). Probar los adaptadores contra esos archivos.
- E2E opcional con Playwright cargando la extensión sin empaquetar.

---

## Estado de la implementación (agente 03, 2026-11-30)

### Uso del widget (para la landing y la extensión)
- Paquete de workspace `@price-tracker-ni/widget` (`packages/widget`). Se importa desde el código fuente TypeScript: `import { mountWidget, RETRY_EVENT } from '@price-tracker-ni/widget'`; los tipos del contrato también salen de ahí (o de `@price-tracker-ni/widget/types`).
- Bundles ya construidos (`npm run build -w @price-tracker-ni/widget`): `dist/widget.js` (ESM) y `dist/widget.iife.js` (global `PriceTrackerWidget`). Incluyen uPlot y su CSS.
- `mountWidget(opts)` sigue exactamente 00 §11. El selector de variante aparece solo si se pasa `onVariantChange` y hay más de una variante.
- **Botón "Reintentar":** `WidgetOptions` no trae un callback para reintentar, así que el widget emite el evento `ptni:retry` (constante `RETRY_EVENT`, con `bubbles` y `composed`) sobre el `host`. Quien monta el widget lo escucha, vuelve a pedir los datos y llama a `update()`.
- Fixtures: `packages/widget/fixtures/index.ts` exporta `HISTORY_FIXTURES` (los de `fixtures/history/` de la raíz más `list-price-jump.json` y `single-point.json`). Vista de desarrollo: `npm run dev -w @price-tracker-ni/widget` → `/dev.html`.
- Tamaño (2026-11-30): `dist/widget.js` 68.6 KB minificado (29.5 KB gzip), uPlot incluido; `npm run build` falla si pasa de 80 KB.
- Diferencias con A.3, todas sin tocar el contrato: con menos de 1 día de historial, la gráfica muestra al menos 1 día. El tooltip muestra el precio "antes" aunque sea igual al precio; la línea punteada sí se oculta. Con `stats: null`, Mínimo, Máximo y Mediana se muestran como "—".

### Propuestas de cambio de contrato (no implementadas)
- **00 §11 `WidgetOptions.onRetry?: () => void`**: el estado `error` pide un botón "Reintentar", pero el contrato no da cómo avisar a quien monta el widget. Mientras tanto se usa el evento DOM `ptni:retry`.
