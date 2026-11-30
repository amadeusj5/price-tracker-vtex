# 04 · Landing page (móvil)

> **Requisito previo:** leer `00-contexto-y-contratos.md`, sobre todo §10 (API) y §11 (widget). Este agente es dueño de `landing/` y `.github/workflows/deploy-landing.yml`. Usa el widget de `packages/widget` (lo construye el agente 03; mientras tanto, trabaja con sus fixtures).

---

## 1. Propósito

La mayoría de la gente consultará desde el celular, y Chrome para Android no admite extensiones. La landing permite **pegar la URL de un producto de SINSA o Simán y ver el mismo widget de historial** que inyecta la extensión.

Solo tracking: **sin cuentas, sin alertas, sin notificaciones, sin promociones bancarias.**

---

## 2. Stack

- Sitio estático con **Vite + TypeScript**, sin framework (o Preact si hace falta, con un máximo de ~10 KB extra).
- Hosting en **GitHub Pages**, en `https://<usuario>.github.io/price-tracker-ni/` (decisión del 2026-11-30: reemplaza a Cloudflare Pages).
- Variable de build `API_BASE_URL`, con la URL del Worker que entrega el agente 02.
- Sin cookies, sin analítica de terceros, sin fuentes externas: usar fuentes del sistema.

```
landing/
├── index.html
├── src/
│   ├── main.ts
│   ├── parse-url.ts     # validación en el cliente (la misma regla que el Worker)
│   └── styles.css
└── public/
    ├── favicon.svg
    └── og-image.png
```

---

## 3. Flujo (en el Whiteboard: "Flujo móvil")

1. El usuario copia el enlace del producto desde la app o el navegador del celular.
2. Lo pega en la landing y toca **"Ver historial"**. También puede llegar con `?url=` en el enlace (ver §5).
3. La landing valida la URL (§4) y llama a `GET {API_BASE_URL}/v1/history?url=<url codificada>`. El Worker traduce la URL a SKU usando el slug y el `?skuId=`.
4. Se muestra el widget con `mountWidget`, con selector de variante si `variants.length > 1`. Al cambiar de variante → `GET /v1/history?store=&sku=` y `update()` del widget.

> La landing **no puede leer el HTML de la tienda**: el navegador no permite leer páginas de otro dominio. Por eso no usa `livePrice`. Toda la resolución la hace el Worker.

---

## 4. Validación de la URL (en el cliente)

La misma regla que en 02 §3.1, para dar feedback inmediato:
- Recortar los espacios del texto pegado. Si el texto incluye más que la URL (por ejemplo "Mira esto https://…"), extraer la primera URL `https://`.
- El host debe estar en la lista de tiendas (generada desde `config/stores.yaml`).
- La ruta debe terminar en `/p`.

Mensajes:
| Caso | Mensaje |
|---|---|
| Vacío | "Pega el enlace de un producto de SINSA o Simán" |
| No es una URL | "Eso no parece un enlace" |
| Tienda no soportada | "Por ahora solo funciona con sinsa.com.ni y ni.siman.com" |
| No es página de producto | "Abre la página del producto y copia ese enlace" |
| 404 `not_tracked_yet` | "Todavía no tenemos historial de este producto" |
| Error de red o 5xx | "No pudimos cargar el historial. Intenta de nuevo" |

---

## 5. Enlaces directos y compartir

- `https://<usuario>.github.io/price-tracker-ni/?url=<url codificada>` carga el historial directamente. Al buscar, actualizar la URL con `history.replaceState`, para que el enlace se pueda copiar y compartir.
- Botón **"Compartir"**: usa `navigator.share()` si existe y, si no, copia el enlace al portapapeles.
- Metadatos Open Graph genéricos (título, descripción, `og-image.png`). En el MVP no se generan por producto.

---

## 6. Diseño

- **Móvil primero** (360–430 px de ancho); en escritorio, una columna centrada de hasta 720 px.
- Estructura: título "¿Cuánto costaba antes?", subtítulo "Pega el enlace de un producto de SINSA o Simán Nicaragua y mira su historial de precio", campo de texto con botón **Pegar** (`navigator.clipboard.readText()` si está disponible), botón **Ver historial**, y debajo el widget.
- Debajo del widget: nombre del producto, tienda y un enlace "Abrir en la tienda" (`product.url`, con `rel="noopener"`).
- Pie: "Proyecto personal · Datos públicos de las tiendas · Solo precios públicos" y un enlace al repo.
- Campo de texto con `inputmode="url"`, `autocomplete="off"` y `enterkeyhint="go"`.
- Lighthouse móvil: Performance ≥ 90 y Accessibility ≥ 95.

---

## 7. Despliegue

- `.github/workflows/deploy-landing.yml`: al hacer push a `main` con cambios en `landing/**`, `packages/widget/**` o `config/**`: build con `BASE_PATH=/<repo>/` y despliegue con `actions/deploy-pages`.
- No necesita secrets: solo la variable de repo `API_BASE_URL` y Pages habilitado en **Settings → Pages → Source: GitHub Actions**.

---

## 8. Criterios de aceptación

- [ ] Pegar `https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p` muestra el widget del SKU `100397771`.
- [ ] Pegar `https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926` muestra la variante de 50 ml; el selector lista también la de 100 ml, y al cambiarla se actualiza el widget.
- [ ] Pegar un texto con la URL en medio ("Mira esto https://… está barato") funciona.
- [ ] `?url=` en el enlace de la landing carga el historial directamente.
- [ ] Todos los mensajes de error de §4 se muestran en su caso.
- [ ] Funciona en Chrome Android y Safari iOS (probar en dispositivo real o en emulación).
- [ ] Lighthouse móvil cumple los umbrales de §6.
- [ ] Sin cookies, ni requests a terceros, ni rastreadores.

## 9. Después del MVP (no construir ahora)
- **Web Share Target (PWA):** que la landing aparezca en el menú "Compartir" del celular y reciba la URL directo, sin copiar y pegar.
- Open Graph por producto (imagen con la gráfica).

---

## 10. Estado de la implementación y verificaciones (agente 04, 2026-11-30)

### Cómo correrla
```sh
npm install
npm test -w landing          # gen:config + vitest (parse-url y flujo completo con happy-dom)
npm run typecheck -w landing
npm run dev:mock -w landing  # landing con la API simulada desde fixtures/history/*.json (sin Worker)
npm run dev -w landing       # contra un Worker local: API_BASE_URL=http://127.0.0.1:8787 por defecto
API_BASE_URL=https://<worker>.workers.dev npm run build -w landing   # build de producción → landing/dist
```
- `API_BASE_URL` es obligatoria para `build` (y debe ser `https://`); sin ella el build falla. `build:mock` genera un sitio con la API simulada.
- Modo mock: los slugs `mock-500` y `mock-red` (p. ej. `https://www.sinsa.com.ni/mock-500/p`) simulan un 5xx y un error de red; cualquier otro slug desconocido responde `404 not_tracked_yet`.
- Un build de producción sin `packages/widget/src/index.ts` falla; en `dev`, `mock` y tests se usa un widget de prueba (`landing/src/dev/widget-stub.ts`).
- El build inyecta en `index.html` una CSP como `<meta http-equiv>` que solo permite `'self'` y el origen de `API_BASE_URL`; `index.html` ya trae `<meta name="referrer" content="no-referrer">`. GitHub Pages no admite encabezados propios, así que `frame-ancestors`, `X-Content-Type-Options` y `Permissions-Policy` ya no se envían.
- `BASE_PATH` (p. ej. `/price-tracker-ni/`) fija la subruta del sitio; por defecto `/`.

### Decisiones
- **Título:** "¿Cuánto costaba antes?" (§6). El original usaba una palabra prohibida en la interfaz (00 §2 y §11); §6 ya está corregido.
- Los errores (§4) los muestra la landing con sus propios mensajes y su botón "Reintentar"; el widget solo se monta en `loading` y `ready`, así que la landing no usa `onRetry`.
- La URL pegada se normaliza a `https://host/ruta/p[?skuId=N]` (sin `utm_*` ni fragmento) antes de llamar al Worker y al escribirla en `?url=`.
- `product.url` de la API solo se usa como enlace si pasa la misma validación que la entrada del usuario.

### Criterios de aceptación (§8), verificados con el widget del agente 03 (commit `a3048e1`) y la API simulada
Pruebas en emulación con Playwright 1.57: Chromium como "Pixel 7" (Chrome Android) y WebKit 26 como "iPhone 14" (Safari iOS), sobre el build `build:mock` servido con `vite preview` y también con `wrangler pages dev` (para aplicar `_headers`). 32 de 32 comprobaciones pasaron en cada servidor. Tras el cambio a GitHub Pages (2026-11-30) se repitió en Chromium "Pixel 7" con `BASE_PATH=/price-tracker-ni/` y la CSP en `<meta>`: widget visible, todas las respuestas 200 y sin violaciones de CSP.

- [x] SINSA `cemento-gris-canal-425kgs-100397771/p` → widget del SKU `100397771` (test `app.test.ts` y E2E).
- [x] Simán `?skuId=2003926` → variante de 50 ml; el selector lista `2003940` y `2003926`; al elegir 100 ml se pide `?store=siman_ni&sku=2003940`, se actualiza el mismo widget y `?url=` pasa a `skuId=2003940`.
- [x] "Mira esto https://… está barato" funciona (test y E2E).
- [x] `?url=` en el enlace de la landing carga el historial directamente.
- [x] Los 6 mensajes de §4 aparecen en su caso; "Reintentar" solo en error de red o 5xx y repite la misma petición.
- [~] Chrome Android y Safari iOS: pasa en emulación (Playwright). **Falta probar en dispositivo real** (no hay dispositivo disponible).
- [x] Lighthouse 12.8 móvil (con el widget real): Performance 99–100, Accessibility 100, Best Practices 100, SEO 100; LCP 1.4 s, CLS ≤ 0.053, TBT 0 ms (portada, Simán y SINSA vía `?url=`).
- [x] Sin cookies, `localStorage`/`sessionStorage` vacíos, cero requests fuera del propio origen y sin errores de consola; el bundle de producción no incluye el mock ni los fixtures. La CSP no rompe nada.

**Pendiente contra datos reales:** repetir los cinco primeros criterios con el Worker desplegado (agente 02) cuando exista `API_BASE_URL`.

### Pasos manuales (humano)
1. Habilitar GitHub Pages: **Settings → Pages → Source: GitHub Actions**.
2. Guardar la URL del Worker en la variable de repo `API_BASE_URL`. El workflow falla con un mensaje claro si falta.
