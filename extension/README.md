# Historial de precios · SINSA y Simán (extensión de Chrome)

Muestra el historial de precio debajo de la galería de fotos en las páginas de producto de SINSA y Simán Nicaragua. Solo para Chrome de escritorio, instalada sin empaquetar. No se publica en la Chrome Web Store.

Sin cuentas, sin alertas, sin telemetría: la extensión solo pide el historial al Worker y lo guarda en `chrome.storage.session` (se borra al cerrar el navegador).

## Construir

Desde la raíz del repo:

```sh
npm install
npm run build -w @price-tracker-ni/extension
```

El build genera `extension/dist/` (manifest, `content.js`, `background.js` e icono). Antes corre `npm run gen:config`, así que los `matches` y `host_permissions` salen siempre de `config/stores.yaml`.

### Cambiar `API_BASE_URL`

La URL del Worker se fija al construir. Sin la variable, se usa `http://localhost:8787` (el `wrangler dev` local):

```sh
API_BASE_URL=https://<nombre>.workers.dev npm run build -w @price-tracker-ni/extension
```

El origen de esa URL se agrega a `host_permissions`. Después de reconstruir, recarga la extensión en `chrome://extensions`.

### Probar sin Worker (datos de ejemplo)

```sh
npm run build:mock -w @price-tracker-ni/extension
```

Responde con los fixtures del widget sin hacer peticiones al Worker. Solo los productos que tienen fixture (por ejemplo el cemento `100397771` de SINSA o el perfume Clinique Happy de Simán) muestran historial; los demás muestran "Todavía no tenemos historial de este producto". Los datos son de ejemplo, no reales.

## Instalar sin empaquetar

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y elige la carpeta `extension/dist`.
4. Abre un producto, por ejemplo `https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p`.

Tras cada build, pulsa el botón de recargar de la extensión en `chrome://extensions` y recarga la pestaña de la tienda.

## Pruebas

```sh
npm test -w @price-tracker-ni/extension        # adaptadores contra HTML real guardado, caché, navegación, colocación
npm run typecheck -w @price-tracker-ni/extension
```

E2E opcional contra las tiendas en vivo (abre unas 26 páginas, bloquea imágenes y fuentes):

```sh
npm run build:mock -w @price-tracker-ni/extension
npx playwright install chromium                 # una vez
npm run e2e -w @price-tracker-ni/extension
```

Necesita un Chromium que acepte `--load-extension` (el de Playwright o Chrome for Testing; Chrome de marca ya no lo acepta). Con `PTNI_CHROMIUM=/ruta/al/ejecutable` se usa otro; con `PTNI_HEADED=1` se ve la ventana. Las capturas quedan en `tmp/e2e/`.

## Estructura

| Archivo | Qué hace |
|---|---|
| `src/content/index.ts` | Arranca el controlador y vigila la URL |
| `src/content/controller.ts` | Un widget por página de producto; descarta respuestas de una página que ya se dejó |
| `src/content/navigation.ts` | Sondeo de `location.href` con *debounce* (navegación SPA) |
| `src/content/anchor.ts` | Coloca `#ptni-root` debajo de la galería o en el panel flotante |
| `src/content/adapters/` | Lectura del SKU (`?skuId=`, `__STATE__`, JSON-LD) y selectores por tienda |
| `src/background/` | Llamada al Worker, caché de sesión y modo de datos de ejemplo |
| `test/fixtures/` | HTML real de 3 productos por tienda (30 nov 2026), sin scripts ni estilos |
