# API (Worker)

Cloudflare Worker de solo lectura en `worker/`. Lee Neon a través de Hyperdrive con el rol `worker_ro` y guarda las respuestas en el caché de Cloudflare.

- Producción: `https://api.price-tracker-ni.workers.dev`
- Todas las respuestas son JSON con `Content-Type: application/json; charset=utf-8`.
- Los tipos TypeScript de la respuesta están en `packages/widget/src/api-types.ts`, y el JSON Schema en `worker/test/history.schema.json`.

| Archivo | Qué hace |
|---|---|
| `src/index.ts` | Rutas, métodos y errores |
| `src/resolve.ts` | Parámetros y URL de producto → tienda, slug y SKU; clave de caché |
| `src/queries.ts` | SQL (como máximo 3 consultas por request) |
| `src/history.ts` | Arma la respuesta de `/v1/history` |
| `src/handlers.ts` | Caché y base de datos por endpoint |

## `GET /v1/history`

Recibe **una** de estas dos formas:

- `?store=sinsa_ni&sku=100397771`
- `?url=<URL del producto codificada>`, por ejemplo `?url=https%3A%2F%2Fni.siman.com%2Ffrag-happy-w-100ml-421786%2Fp%3FskuId%3D2003926`

Cómo resuelve una URL:

1. Debe ser `https:` y su host debe estar en los `hosts` de alguna tienda de `config/stores.yaml`.
2. La ruta debe terminar en `/p` o `/p/`. El slug es la ruta sin `/` inicial ni `/p` final, decodificada y en minúsculas.
3. Si trae `?skuId=` (solo dígitos), se usa ese SKU sin ceros a la izquierda. Si no trae, o ese SKU no es de ese producto, se usa el de `position = 0`.
4. Se ignoran los demás parámetros (`utm_*`, etc.) y el fragmento.

### Respuesta 200

```json
{
  "store": {
    "key": "siman_ni", "name": "Simán Nicaragua", "currency": "NIO",
    "country": "NI", "locale": "es-NI", "timezone": "America/Managua"
  },
  "product": {
    "product_id": "2003942",
    "name": "Clinique Happy Perfume Spray",
    "brand": "Clinique",
    "url": "https://ni.siman.com/frag-happy-w-100ml-421786/p"
  },
  "sku": {
    "sku_id": "2003926", "name": "Clinique Happy Perfume Spray 50ml",
    "images": ["https://siman.vteximg.com.br/arquivos/ids/371325/441282100000_22.jpg?v=637250976879770000"]
  },
  "variants": [
    { "sku_id": "2003940", "name": "Clinique Happy Perfume Spray 100ml", "current_price": 3360.00, "available": true },
    { "sku_id": "2003926", "name": "Clinique Happy Perfume Spray 50ml",  "current_price": 2572.50, "available": true }
  ],
  "current": { "price": 2572.50, "list_price": 3675.00, "available": true, "checked_at": "2026-11-30T18:00:00Z" },
  "series": [
    { "t": "2026-11-30T12:00:00Z", "price": 2572.50, "list_price": 3675.00, "available": true }
  ],
  "gaps": [],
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

| Campo | Contenido |
|---|---|
| `store` | Datos de la tienda de `config/stores.yaml`: el widget toma de aquí la moneda, el formato (`locale`) y la zona horaria |
| `sku.images` | Hasta 3 fotos del SKU en el servidor de imágenes de VTEX de la tienda; `[]` si no tiene |
| `variants` | Todos los SKUs activos del producto, por `position`. Vacío (`[]`) en tiendas sin variantes (SINSA) |
| `current` | Valores actuales del SKU; `checked_at` es la última corrida que lo vio |
| `series` | Todo el historial del SKU, ordenado por `t`. Es una función escalonada: cada punto vale hasta el siguiente. El cliente filtra por rango |
| `gaps` | Tramos sin datos de la tienda (ver [base-de-datos.md](base-de-datos.md#huecos-de-datos)), incluido el que sigue abierto |
| `stats` | `price_stats` del SKU, o `null` si aún no se calcularon. Las proporciones son fracciones: `-0.0323` es −3.23 % |
| `events` | Eventos de `config/events.yaml` del país de la tienda (o sin `countries`) que se cruzan con el historial, comparados en fechas de la zona de la tienda |
| `tracking_since` | Primer evento del SKU |
| `last_price_change_at` | Último evento del SKU |

El dinero se redondea a 2 decimales y las proporciones a 4. Las fechas van en ISO 8601 UTC con `Z`.

### Errores

Siempre con este formato:

```json
{ "error": { "code": "not_tracked_yet", "message": "Este producto todavía no está en nuestro historial." } }
```

| HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `invalid_params` | Faltan parámetros, vienen las dos formas a la vez, el SKU no cumple `^\d{1,20}$` o la URL no es de una página de producto |
| 400 | `unsupported_store` | Host o `store` desconocidos |
| 404 | `not_tracked_yet` | El producto o SKU no está en la base de datos |
| 404 | `not_found` | Ruta inexistente |
| 405 | `method_not_allowed` | Método distinto de `GET` u `OPTIONS` (con `Allow: GET, OPTIONS`) |
| 500 | `internal` | Cualquier otro error. El detalle va a los logs del Worker, nunca a la respuesta |

## `GET /v1/health`

```json
{ "stores": [ { "key": "sinsa_ni", "last_success_at": "2026-11-30T18:00:00Z", "skus_active": 43990 } ] }
```

`last_success_at` es el fin de la última corrida `success` de la tienda, o `null` si no hay ninguna.

## Caché

- Clave: la URL canónica del request, con solo `store`, `sku` y `url` y, dentro de `url`, solo el slug y el `skuId`, más `rev`: el fin de la última corrida terminada de la tienda, sea `success`, `partial` o `failed`, porque todas escriben precios (de cualquier tienda en `/v1/health`). Dos URLs que solo difieren en `utm_*` comparten la entrada.
- Cada request lee primero ese `rev`, una consulta mínima. Cuando termina una corrida, la clave cambia y la siguiente petición arma la respuesta de nuevo: nunca se sirve un dato anterior a la última corrida.
- En el caché de Cloudflare, 200 y 404 se guardan 6 h (`public, max-age=21600`). Al navegador se le envía `public, max-age=60`; los demás errores → `no-store`.

## Conteo de búsquedas

Cada `GET /v1/history` válido escribe un punto en el dataset `price_tracker_searches` de Workers Analytics Engine (`src/usage.ts`), antes de la caché, así que también cuentan las respuestas cacheadas:

| Campo | Valor |
|---|---|
| `blob1` | `landing` (el `Origin` es `LANDING_ORIGIN`), `extension` (`chrome-extension://…`) u `other` |
| `blob2` | Tienda (`index1` también) |
| `blob3` | `found` (200), `not_tracked` (404) o `error` |
| `blob4` | `url` o `sku`, según cómo se pidió |
| `blob5` | El producto: el `skuId`, o el slug de la URL si no trae `skuId` (hasta 120 caracteres). Nunca la URL completa, cuyos parámetros pueden llevar datos de la persona |

No se guarda la IP ni nada de quien buscó: son totales por producto, sin sesión. Para verlo, en el panel de Cloudflare → Workers & Pages → Analytics Engine, o con la API de SQL:

```sql
SELECT blob1 AS origen, blob3 AS resultado, SUM(_sample_interval) AS busquedas
FROM price_tracker_searches
WHERE timestamp > NOW() - INTERVAL '7' DAY
GROUP BY origen, resultado
```

Lo más buscado que todavía no seguimos:

```sql
SELECT blob2 AS tienda, blob5 AS producto, SUM(_sample_interval) AS busquedas
FROM price_tracker_searches
WHERE blob3 = 'not_tracked' AND timestamp > NOW() - INTERVAL '30' DAY
GROUP BY tienda, producto
ORDER BY busquedas DESC
LIMIT 20
```

## CORS y seguridad

- `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, OPTIONS`, `Access-Control-Max-Age: 86400`. `OPTIONS` responde 204.
- Todas las consultas son parametrizadas.
- El Worker se conecta con `worker_ro`, que solo tiene `SELECT`.

## Desarrollo

Requiere Node 22.12+ para `wrangler dev` y `wrangler deploy`; los tests corren en Node 20+.

```sh
# Postgres desechable (los tests borran el esquema: nunca apuntarlos a Neon)
docker run -d --name ptni-worker-dev-pg -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=ptni_dev \
  -p 127.0.0.1:54329:5432 postgres:17-alpine

npm install
WORKER_TEST_PG_ADMIN_URL=postgres://postgres:dev@127.0.0.1:54329/ptni_dev npm test -w worker
```

Los tests corren dentro del runtime de Workers (`@cloudflare/vitest-plugin`). Antes de cada corrida recrean el esquema con `db/migrations/*.sql`, cargan `worker/test/sql/seed.sql` y se conectan por el binding `HYPERDRIVE` con un rol de solo lectura. Las respuestas se validan contra `history.schema.json`.

Servidor local contra una base local:

```sh
export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=postgres://<usuario>:<contraseña>@127.0.0.1:54329/<base>
npm run dev -w worker        # http://localhost:8787/v1/health
```

### Fixtures

`fixtures/history/*.json` son respuestas de ejemplo de `/v1/history` (SINSA sin variantes, Simán con 2 variantes, `stats: null`, historial corto, con huecos y el error `not_tracked_yet`). Las usan el widget, la extensión y la landing en modo de datos de ejemplo. `npm run check:fixtures` las valida contra los tipos.
