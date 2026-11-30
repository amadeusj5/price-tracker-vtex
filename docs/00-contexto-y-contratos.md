# 00 · Contexto y contratos compartidos — Price Tracker NI

> **Lee este documento primero.** Es la fuente de verdad para todos los agentes. Los documentos 01–04 asumen todo lo que está aquí. Si algo en un documento de flujo contradice este, gana este documento; repórtalo.
>
> Diagrama de referencia: Whiteboard "Price Tracker NI — System Design" (https://claude.ai/artifact/GJPJHxhxtB7gs2YMUzALvf).
> Fecha de las verificaciones: 30 nov 2026.

---

## 1. Qué construimos

Un rastreador de precios estilo **Keepa** para dos tiendas de Nicaragua: **SINSA** (sinsa.com.ni, construcción/ferretería/hogar) y **Simán Nicaragua** (ni.siman.com, moda/belleza/hogar).

Propósito: que el usuario vea el **historial real de precio** de un producto y sepa si un "descuento" (sobre todo en Black Friday) es real o si la tienda infló el precio "antes".

### Clientes
1. **Extensión de Chrome (escritorio):** al abrir una página de producto en SINSA o Simán, inyecta debajo de la galería de fotos un widget con la gráfica de historial.
2. **Landing page (móvil):** página simple donde se pega la URL del producto y se muestra **el mismo widget**.

### Alcance del MVP
- Catálogo **completo** de ambas tiendas, solo Nicaragua.
- Solo el **precio público** (sin promociones bancarias ni cupones de carrito).
- Solo **tracking y visualización**. **No hay notificaciones, alertas, recordatorios, cuentas ni login.**
- Costo de infraestructura: **$0** (solo planes gratuitos).

### Fuera del MVP (no construir)
Alertas o "seguir precio" · notificaciones (Telegram, email, push) · cuentas o autenticación de usuarios · promociones bancarias · ranking de ventas · comparación internacional · contador de seguidores · distintivos en listados o búsquedas · agregar productos bajo demanda · otros países o tiendas (el diseño debe permitirlo, pero no se implementa ahora) · publicación en la Chrome Web Store.

---

## 2. Decisiones tomadas (no reabrir sin consultar)

| Decisión | Detalle |
|---|---|
| Costo $0 | Solo servicios con plan gratuito |
| Repo **público** en GitHub | Requisito para que GitHub Actions sea gratis. Las credenciales van en GitHub Secrets |
| Solo precio público | Se ignoran promociones bancarias y de carrito |
| Sin notificaciones | El sistema solo rastrea y muestra |
| Móvil = landing page | La extensión solo funciona en Chrome de escritorio |
| Solo Nicaragua por ahora | Tiendas y países configurables para expandir después |
| Sin Redis, sin cola, sin API Gateway | Innecesarios a esta escala |
| Postgres simple (sin TimescaleDB) | No hace falta con este volumen |
| Sin veredictos (opción B) | Se muestran solo hechos: comparación con la mediana de 90 días, con el mínimo histórico y el cambio del precio "antes". Nunca etiquetas como "oferta" o "engañoso" |

---

## 3. Arquitectura

```
                 ┌────────────────────────── ESCRITURA (GitHub Actions, cron) ─────────────────────────┐
 SINSA (VTEX) ◄──┤ Recolector Python ──► Detector de cambios ──► Neon Postgres ◄── Motor de estadíst.  │
 Simán (VTEX) ◄──┤ (por subcategoría)      (solo escribe cambios)      ▲            (estadísticas/SKU)  │
                 │        └──► JSON crudo → artifact de Actions (90 días)                              │
                 └──────────────────────────────────────────────────────┼──────────────────────────────┘
                                                                        │ (Hyperdrive)
                 ┌────────────────────────── LECTURA (Cloudflare) ───────┼─────────────────────────────┐
                 │  Extensión Chrome ──┐                                 │                             │
                 │                     ├──► Cloudflare Worker (API + Cache API) ──► Hyperdrive ──► Neon │
                 │  Landing (GH Pages)─┘                                                               │
                 └─────────────────────────────────────────────────────────────────────────────────────┘
```

**Regla clave:** solo el **recolector** (detector de cambios) y el **motor de estadísticas** escriben en la base de datos. El Worker es **solo lectura**.

### Servicios y límites del plan gratuito

| Servicio | Uso | Límite gratis relevante |
|---|---|---|
| GitHub Actions | Cron del recolector y del análisis, CI/CD | Gratis en repos públicos. **Los workflows programados se desactivan si el repo pasa 60 días sin actividad** |
| Neon Postgres | Base de datos | 1 GB de almacenamiento por proyecto, 100 CU-horas/mes, se apaga sola tras 5 min sin uso |
| Cloudflare Workers | API de lectura | 100,000 requests/día, **10 ms de CPU por request**, 50 subrequests por invocación |
| Cloudflare Hyperdrive | Pool de conexiones Worker → Neon | 100,000 consultas/día |
| GitHub Pages | Hosting de la landing | Gratis en repos públicos; `https://<usuario>.github.io/price-tracker-ni/`. Sin encabezados propios: la CSP va en `<meta>` |
| Artifacts de GitHub Actions | JSON crudo de cada corrida | Retención configurable de 1 a 400 días; usar 90 |

**Presupuesto estimado (validar en producción):**
- Neon: entre 60 y 100 mil SKUs; si ~5% cambia de precio al día, crece **300–400 MB/año**. 1 GB alcanza para ~2–3 años.
- CU-horas: ~4 corridas/día × ~15 min ≈ 1 h/día de cómputo, más lo que despierte el Worker. Vigilar el consumo mensual.

---

## 4. Estructura del repositorio (monorepo)

```
price-tracker-ni/
├── config/
│   ├── stores.yaml          # Tiendas (ver §5)
│   ├── events.yaml          # Eventos comerciales para las bandas de la gráfica (ver §9)
│   └── analysis.yaml        # Ventanas de las estadísticas (ver doc 01 §6)
├── db/
│   └── migrations/          # SQL versionado (001_init.sql, …) — dueño: agente 01
├── collector/               # Python: recolector + detector + estadísticas — agente 01
├── worker/                  # TypeScript, Cloudflare Worker — agente 02
├── packages/
│   └── widget/              # TypeScript: componente de la gráfica compartido — agente 03
├── extension/               # Chrome MV3 — agente 03
├── landing/                 # Página estática para GitHub Pages — agente 04
├── .github/workflows/       # collect.yml, deploy-worker.yml, deploy-landing.yml, ci.yml
└── docs/                    # Estos documentos de handoff
```

---

## 5. Configuración de tiendas (`config/stores.yaml`)

Agregar una tienda o un país debe ser **una entrada de configuración, sin cambiar código**.

```yaml
stores:
  - key: sinsa_ni              # ID estable; se usa en la BD y en la API
    name: SINSA
    country: NI
    currency: NIO
    base_url: https://www.sinsa.com.ni
    hosts: [www.sinsa.com.ni, sinsa.com.ni]
    platform: vtex
    variants: false            # SINSA: 1 SKU por producto (verificado)
    sales_channel: null        # Usar el canal por defecto (no enviar sc)
    active: true
  - key: siman_ni
    name: Simán Nicaragua
    country: NI
    currency: NIO
    base_url: https://ni.siman.com
    hosts: [ni.siman.com]
    platform: vtex
    variants: true             # Simán: varios SKUs por producto (tallas, colores, tamaños)
    sales_channel: null        # Simán responde 401 si se envía sc → NO enviarlo
    active: true
```

El Worker y la extensión necesitan la misma lista de hosts. Generar `worker/src/stores.generated.ts` y `extension/src/stores.generated.ts` desde este YAML en el build; no copiarla a mano.

---

## 6. Hechos verificados sobre las tiendas (30 nov 2026)

Las dos tiendas usan **VTEX** (render-server de VTEX IO). Verificado en Chrome:

| Hecho | SINSA | Simán NI |
|---|---|---|
| API pública de catálogo sin autenticación | ✅ `/api/catalog_system/pub/products/search` | ✅ igual |
| Árbol de categorías | ✅ `/api/catalog_system/pub/category/tree/4` (17 departamentos, 435 subcategorías finales) | ✅ igual (30 departamentos, 1,202 subcategorías finales, 568 con productos) |
| Total de productos | 43,990 | ~20,088 (puede haber productos repetidos en varias categorías, como "Moda" y "Mujer") |
| Subcategoría más grande | Pisos y paredes de cerámica: 2,027 | Blusas de mujer: 856 |
| Subcategorías con más de 2,500 productos | 0 | 0 |
| Variantes por producto | **Ninguna**: 0 de 870 productos con más de 1 SKU; cada color o tamaño es otro producto | **Sí**: ~5.3 SKUs por producto en ropa |
| Vendedor | Solo `1:SINSA` | Solo `1:Siman` |
| Canal de venta | Solo `sc=1`; los demás devuelven 404 | Enviar `sc` devuelve 401 → **no enviarlo** |
| ¿El precio cambia por sucursal? | **No.** Cambiar Jinotepe → Chinandega no cambió ningún precio (11 productos comparados). El selector es solo para retiro en tienda | No aplica |
| Moneda | NIO | NIO |
| SKU y precio en el HTML del servidor | ✅ `__STATE__` y JSON-LD | ✅ `__STATE__` y JSON-LD |
| Formato del SKU en JSON-LD | Con ceros a la izquierda: `000100397771` | `02003940` |
| Formato del SKU en API y `__STATE__` | `100397771` | `2003940` |
| Variante seleccionada en la URL | No aplica | `?skuId=2003926`; cambia **sin recargar la página** |
| Variante por defecto (sin `?skuId`) | El único SKU | En la prueba fue `items[0]` (100 ml) |
| Datos basura | Nombres con `&` al inicio ("&CEMENTO GRIS…"); `AvailableQuantity: 99999` como valor de relleno | — |

**Respuesta de ejemplo de la API (SINSA, recortada):**
```json
[{
  "productId": "100397771",
  "productName": "&CEMENTO GRIS CANAL 42.5KGS",
  "brand": "Cemex",
  "linkText": "cemento-gris-canal-425kgs-100397771",
  "categories": ["/Construcción/Cementos y repellos/Cemento Tipo Portlan/", "/Construcción/Cementos y repellos/", "/Construcción/"],
  "items": [{
    "itemId": "100397771",
    "name": "...",
    "ean": "...",
    "sellers": [{ "sellerId": "1", "commertialOffer": {
      "Price": 522.57, "ListPrice": 522.57, "PriceWithoutDiscount": 522.57, "AvailableQuantity": 99999
    }}]
  }]
}]
```

**Ejemplo de Simán con descuento:** Clinique Happy 100 ml → `Price: 3360.0`, `ListPrice: 4800.0`. La variante de 50 ml (SKU `2003926`) → C$2,572.50, con precio "antes" de C$3,675.00.

### Pendientes de verificar (cada agente verifica los suyos)
- [ ] Límite exacto de paginación de VTEX: ~2,500 resultados por consulta, con `_to` máximo cerca de 2,499 (agente 01).
- [ ] Si la búsqueda devuelve productos **sin stock** o los oculta (agente 01).
- [ ] Si `__STATE__` se actualiza al navegar dentro del sitio sin recargar, o se queda con el producto de la carga inicial (agente 03).
- [ ] Selectores del DOM para inyectar el widget debajo de la galería en cada tienda (agente 03).
- [ ] Si un commit hecho por un workflow cuenta como "actividad" para evitar que GitHub apague el cron a los 60 días (agente 01).

---

## 7. Convenciones

- **Tiempos:** guardar siempre en UTC (`timestamptz`). Mostrar en `America/Managua`.
- **Dinero:** `NUMERIC(12,2)` en la BD; números en el JSON de la API. La moneda viene de la tienda (`NIO`).
- **SKU canónico:** el `itemId` de la API de VTEX como **string, sin ceros a la izquierda** (`"100397771"`). Normalizar al leer del JSON-LD con `sku.replace(/^0+/, '')`.
- **Identidad de un producto:** `(store_key, product_id)`. **De un SKU:** `(store_key, sku_id)`. Nunca usar solo el SKU: al expandir a otros países, el mismo SKU de Simán puede existir con otro precio.
- **Slug:** el `linkText` de VTEX = la ruta de la URL sin `/` inicial ni `/p` final.
- **Nombres:** quitar `&` y espacios sobrantes al inicio.
- **Idioma:** código e identificadores en inglés; texto visible al usuario en español.

---

## 8. Esquema de la base de datos (Neon Postgres)

Dueño: agente 01. Archivo: `db/migrations/001_init.sql`. Los demás agentes solo leen.

```sql
CREATE TABLE stores (
  key         TEXT PRIMARY KEY,               -- 'sinsa_ni', 'siman_ni'
  name        TEXT NOT NULL,
  country     CHAR(2) NOT NULL,
  currency    CHAR(3) NOT NULL,
  base_url    TEXT NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE products (
  id             BIGSERIAL PRIMARY KEY,
  store_key      TEXT NOT NULL REFERENCES stores(key),
  product_id     TEXT NOT NULL,                -- productId de VTEX
  link_text      TEXT NOT NULL,                -- slug de la URL
  name           TEXT NOT NULL,                -- ya limpio (sin '&')
  brand          TEXT,
  category_path  TEXT,                         -- '/Construcción/Cementos y repellos/…/'
  first_seen_at  TIMESTAMPTZ NOT NULL,
  last_seen_at   TIMESTAMPTZ NOT NULL,         -- última corrida donde apareció
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (store_key, product_id)
);
CREATE UNIQUE INDEX products_store_link_idx ON products (store_key, link_text);

CREATE TABLE skus (
  id                  BIGSERIAL PRIMARY KEY,
  product_fk          BIGINT NOT NULL REFERENCES products(id),
  store_key           TEXT NOT NULL REFERENCES stores(key),
  sku_id              TEXT NOT NULL,           -- itemId canónico
  name                TEXT NOT NULL,           -- ej. "Clinique Happy Perfume Spray 50ml"
  ean                 TEXT,
  position            SMALLINT NOT NULL,       -- índice en items[] (0 = variante por defecto)
  current_price       NUMERIC(12,2),
  current_list_price  NUMERIC(12,2),
  current_available   BOOLEAN,
  first_seen_at       TIMESTAMPTZ NOT NULL,
  last_seen_at        TIMESTAMPTZ NOT NULL,
  last_checked_at     TIMESTAMPTZ NOT NULL,    -- última vez que se recolectó (cambie o no)
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (store_key, sku_id)
);
CREATE INDEX skus_product_idx ON skus (product_fk, position);

-- Solo se inserta una fila cuando cambia price, list_price o available (o la primera vez que se ve el SKU)
CREATE TABLE price_events (
  sku_fk       BIGINT NOT NULL REFERENCES skus(id),
  observed_at  TIMESTAMPTZ NOT NULL,
  price        NUMERIC(12,2) NOT NULL,
  list_price   NUMERIC(12,2) NOT NULL,
  available    BOOLEAN NOT NULL,
  run_id       BIGINT NOT NULL,
  PRIMARY KEY (sku_fk, observed_at)
);

CREATE TABLE collector_runs (
  id              BIGSERIAL PRIMARY KEY,
  store_key       TEXT NOT NULL REFERENCES stores(key),
  started_at      TIMESTAMPTZ NOT NULL,
  finished_at     TIMESTAMPTZ,
  status          TEXT NOT NULL CHECK (status IN ('running','success','partial','failed')),
  categories_ok   INT NOT NULL DEFAULT 0,
  categories_fail INT NOT NULL DEFAULT 0,
  products_seen   INT NOT NULL DEFAULT 0,
  skus_seen       INT NOT NULL DEFAULT 0,
  events_written  INT NOT NULL DEFAULT 0,
  errors          JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX collector_runs_store_idx ON collector_runs (store_key, started_at DESC);

-- Solo hechos calculados; sin veredictos ni etiquetas de juicio (decisión: opción B)
CREATE TABLE price_stats (
  sku_fk                 BIGINT PRIMARY KEY REFERENCES skus(id),
  computed_at            TIMESTAMPTZ NOT NULL,
  history_days           INT NOT NULL,
  median_price_90d       NUMERIC(12,2),        -- precio habitual (ver doc 01 §6); NULL si no hay datos
  pct_vs_median_90d      NUMERIC(8,4),         -- (actual - mediana) / mediana; 0.18 = +18 %
  min_price_all          NUMERIC(12,2),
  max_price_all          NUMERIC(12,2),
  min_price_90d          NUMERIC(12,2),
  pct_vs_min_all         NUMERIC(8,4),         -- (actual - mínimo histórico) / mínimo
  list_price_change_30d  NUMERIC(8,4)          -- cambio del precio "antes": máx. últimos 30 d vs. mediana previa
);
```

**Huecos de datos:** se calculan a partir de `collector_runs`. Si una tienda pasó más de **36 h** sin una corrida `success`, ese tramo es un hueco "sin datos". Si ese tramo sigue abierto al momento de la consulta (la última corrida `success` fue hace más de 36 h), el hueco va desde esa corrida hasta "ahora". La gráfica **nunca** debe dibujar una línea plana sobre un hueco.

---

## 9. Eventos comerciales (`config/events.yaml`)

Bandas sombreadas en la gráfica. Mantener a mano.

```yaml
events:
  - name: Black Friday 2026
    start: 2026-11-27
    end: 2026-11-29
  - name: Cyber Monday 2026
    start: 2026-11-30
    end: 2026-11-30
```
Agregar más (Día de las Madres en Nicaragua el 30 de mayo, Navidad, etc.) cuando haga falta. El Worker los incluye en la respuesta.

---

## 10. Contrato de la API (Worker)

Base: `https://<nombre>.workers.dev`. Todas las respuestas son JSON con `Content-Type: application/json; charset=utf-8`.

### `GET /v1/history`

Se llama con **una** de estas dos formas:
- `?store=sinsa_ni&sku=100397771`
- `?url=<URL del producto codificada>`. Ejemplo: `?url=https%3A%2F%2Fni.siman.com%2Ffrag-happy-w-100ml-421786%2Fp%3FskuId%3D2003926`

Cómo resuelve la forma `url`:
1. Busca el host en `stores.yaml`. Si no está → `400 unsupported_store`.
2. Toma el slug: la ruta sin `/` inicial y sin `/p` final.
3. Si hay `skuId` en la URL, usa ese SKU. Si no, usa el de `position = 0`.

**200 OK:**
```json
{
  "store": { "key": "siman_ni", "name": "Simán Nicaragua", "currency": "NIO" },
  "product": {
    "product_id": "2003942",
    "name": "Clinique Happy Perfume Spray",
    "brand": "Clinique",
    "url": "https://ni.siman.com/frag-happy-w-100ml-421786/p"
  },
  "sku": { "sku_id": "2003926", "name": "Clinique Happy Perfume Spray 50ml" },
  "variants": [
    { "sku_id": "2003940", "name": "Clinique Happy Perfume Spray 100ml", "current_price": 3360.00, "available": true },
    { "sku_id": "2003926", "name": "Clinique Happy Perfume Spray 50ml",  "current_price": 2572.50, "available": true }
  ],
  "current": { "price": 2572.50, "list_price": 3675.00, "available": true, "checked_at": "2026-11-30T18:00:00Z" },
  "series": [
    { "t": "2026-11-30T12:00:00Z", "price": 2572.50, "list_price": 3675.00, "available": true }
  ],
  "gaps": [ { "from": "2026-12-03T00:00:00Z", "to": "2026-12-04T06:00:00Z" } ],
  "stats": {
    "history_days": 0,
    "median_price_90d": null,
    "pct_vs_median_90d": null,
    "min_price_all": 2572.50,
    "max_price_all": 2572.50,
    "min_price_90d": 2572.50,
    "pct_vs_min_all": 0,
    "list_price_change_30d": null,
    "computed_at": "2026-11-30T18:05:00Z"
  },
  "events": [ { "name": "Black Friday 2026", "start": "2026-11-27", "end": "2026-11-29" } ],
  "tracking_since": "2026-11-30T12:00:00Z",
  "last_price_change_at": "2026-11-30T12:00:00Z"
}
```

- `series` es una **función escalonada**: cada punto vale hasta el siguiente. Va ordenada por `t` ascendente y trae todo el historial (es pequeño porque solo hay cambios). El cliente filtra por rango.
- `variants` va vacío (`[]`) en SINSA.
- `stats` es `null` si las estadísticas aún no se han calculado para ese SKU. Son **solo hechos**: la API nunca devuelve veredictos ni etiquetas como "oferta" o "engañoso".

**Errores** (siempre con este formato):
```json
{ "error": { "code": "not_tracked_yet", "message": "Este producto todavía no está en nuestro historial." } }
```
| HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `invalid_params` | Faltan parámetros, vienen los dos a la vez o el SKU no cumple `^\d{1,20}$` |
| 400 | `unsupported_store` | Host o `store` desconocidos |
| 404 | `not_tracked_yet` | El producto o SKU no está en la BD |
| 404 | `not_found` | Ruta inexistente |
| 405 | `method_not_allowed` | Método distinto de `GET` u `OPTIONS` |
| 500 | `internal` | Cualquier otro error (no exponer detalles) |

**Caché:** 200 → `Cache-Control: public, max-age=3600`; 404 → `max-age=600`; 4xx/5xx restantes → `no-store`.
**CORS:** `Access-Control-Allow-Origin: *`. Los datos son públicos y la API es de solo lectura.

### `GET /v1/health`
```json
{ "stores": [ { "key": "sinsa_ni", "last_success_at": "2026-11-30T18:00:00Z", "skus_active": 43990 } ] }
```

---

## 11. Contrato del widget (`packages/widget`)

Lo construye el agente 03 y lo usan la extensión y la landing. Los tipos de la API (§10) viven en `packages/widget/src/api-types.ts`, sin DOM, para que el Worker los importe; `types.ts` los reexporta junto con los del widget. Debe ser **framework-agnóstico** (TypeScript + DOM) y renderizarse dentro de un **Shadow DOM** que el propio widget crea.

```ts
export interface WidgetOptions {
  host: HTMLElement;                      // contenedor donde se monta (el widget crea el shadowRoot)
  data: HistoryResponse | null;           // respuesta de GET /v1/history
  state: 'loading' | 'ready' | 'not_tracked_yet' | 'error';
  livePrice?: { price: number; listPrice: number }; // precio leído de la página en vivo (solo la extensión)
  onVariantChange?: (skuId: string) => void;        // landing: el usuario cambia de variante
  onRetry?: () => void;                             // el usuario pulsó "Reintentar" en el estado error
  locale?: 'es-NI';
  timeZone?: 'America/Managua';
}
export function mountWidget(opts: WidgetOptions): { update(o: Partial<WidgetOptions>): void; destroy(): void };
```

**Qué muestra el widget (wireframe en el Whiteboard):**
1. **Encabezado:** "Historial de precio" y, si hay variantes, el selector de variante (solo en la landing; en la extensión la variante la decide la página).
2. **Datos clave** (solo hechos, sin juicios): ver la tabla de abajo.
3. **Rangos:** 1 mes · 3 meses · 1 año · Todo (por defecto: 3 meses o "Todo" si hay menos de 3 meses de historial).
4. **Gráfica escalonada:**
   - línea sólida = precio de venta;
   - línea punteada = precio "antes" (`list_price`);
   - bandas sombreadas = `events`;
   - zonas grises con la etiqueta "sin datos" = `gaps`;
   - tooltip con fecha y los dos precios en C$.
5. **Estadísticas:** Actual · Mínimo · Máximo · Mediana 90 días (en C$).
6. **Pie:** "Rastreando desde {fecha}" · "Actualizado hace X" (`current.checked_at`) · "Último cambio hace X".

**Datos clave** (fila de "chips" neutros, todos del mismo estilo y **sin colores de bueno/malo**). Cada uno aparece solo si su dato no es `null`:

| Dato | Texto | Ejemplo |
|---|---|---|
| `pct_vs_median_90d` | "{±pct}% vs. su mediana de 90 días (C${mediana})" | "+18% vs. su mediana de 90 días (C$3,400.00)" |
| `pct_vs_min_all` | "{pct}% sobre su mínimo histórico (C${min})", o "En su mínimo histórico" si es 0 | "8% sobre su mínimo histórico (C$3,100.00)" |
| `list_price_change_30d` | "El precio 'antes' {subió/bajó} {pct}% en los últimos 30 días". Mostrar solo si el valor absoluto es ≥ 5% | "El precio 'antes' subió 30% en los últimos 30 días" |
| `history_days` < 30 | "Historial de {n} días: las comparaciones serán más útiles con más datos" | — |

Porcentajes redondeados sin decimales y con signo. **Nunca** usar las palabras "oferta", "engañoso", "inflado" ni "buen/mal precio": el usuario saca su propia conclusión.

**Estados:** `loading` → esqueleto; `not_tracked_yet` → "Todavía no tenemos historial de este producto"; `error` → "No pudimos cargar el historial" con botón Reintentar, que llama a `onRetry`.

**Librería de gráficas:** **uPlot** (liviana y con soporte para series escalonadas). No usar librerías que pesen más de ~60 KB minificadas.

**Formato:** moneda `Intl.NumberFormat('es-NI', { style: 'currency', currency: 'NIO' })` → "C$3,360.00"; fechas en `America/Managua`.

---

## 12. Plan de trabajo y dependencias

```
01 Recolector (empieza YA — el historial no se puede recuperar después)
   └─► 02 Worker (necesita el esquema y datos en Neon)
          ├─► 03 Widget + Extensión
          └─► 04 Landing (usa el widget de 03)
```
- Los agentes **02, 03 y 04 pueden empezar en paralelo** con datos de prueba (fixtures que respeten §10) mientras 01 llena la BD.
- Contratos congelados: §5, §8, §10 y §11. Cualquier cambio requiere aprobación y actualizar este documento.

### Definición de "terminado" del MVP
- [ ] El recolector corre solo cada 6 h, sin errores, sobre ambas tiendas completas.
- [ ] `GET /v1/history` responde para cualquier SKU recolectado en menos de 300 ms (p95, con caché caliente).
- [ ] La extensión muestra el widget en páginas de producto de SINSA y Simán, y se actualiza al cambiar de variante en Simán.
- [ ] La landing muestra el mismo widget al pegar una URL desde el celular.
- [ ] Costo total: $0.
