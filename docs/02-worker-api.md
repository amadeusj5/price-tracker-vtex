# 02 · Cloudflare Worker (API de lectura)

> **Requisito previo:** leer `00-contexto-y-contratos.md`, sobre todo §8 (esquema), §10 (contrato de la API) y §5 (tiendas). Este agente es dueño de `worker/` y `.github/workflows/deploy-worker.yml`.

---

## 1. Responsabilidad

Servir el historial de precios a la extensión y a la landing, **solo en modo lectura**, desde Neon (a través de Hyperdrive), con caché en el borde. No escribe en la BD, no tiene autenticación de usuarios y no envía notificaciones.

---

## 2. Stack

- **TypeScript**, Cloudflare Workers con **Wrangler** (última versión estable).
- **Hyperdrive** apuntando a Neon. Cliente: `postgres` (postgres.js) o `pg`, siguiendo la guía oficial de Hyperdrive para Neon.
- **Cache API** (`caches.default`) para guardar respuestas.
- Tests: `vitest` con `@cloudflare/vitest-pool-workers`, contra una BD de desarrollo cargada con `db/fixtures/dev_seed.sql` (lo entrega el agente 01).

```
worker/
├── wrangler.toml
├── src/
│   ├── index.ts            # router
│   ├── stores.generated.ts # generado desde config/stores.yaml (no editar)
│   ├── events.generated.ts # generado desde config/events.yaml
│   ├── resolve.ts          # URL → (store, slug, skuId)
│   ├── queries.ts          # SQL
│   ├── history.ts          # arma la respuesta de §10 del doc 00
│   └── errors.ts
└── test/
```

`wrangler.toml` (referencia):
```toml
name = "price-tracker-ni"
main = "src/index.ts"
compatibility_date = "2026-11-01"
compatibility_flags = ["nodejs_compat"]

[[hyperdrive]]
binding = "HYPERDRIVE"
id = "<id del Hyperdrive creado con: wrangler hyperdrive create price-tracker-ni --connection-string=...>"
```

---

## 3. Endpoints

Implementar **exactamente** el contrato de 00 §10:
- `GET /v1/history?store=&sku=` o `GET /v1/history?url=`
- `GET /v1/health`
- `OPTIONS *` → respuesta 204 con los headers CORS
- Cualquier otra ruta → 404 `not_found`; cualquier otro método → 405 `method_not_allowed` (00 §10)

### 3.1 Resolver una URL (`resolve.ts`)
```ts
// Entrada: "https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926"
// Salida:  { storeKey: "siman_ni", slug: "frag-happy-w-100ml-421786", skuId: "2003926" }
```
Reglas:
- Solo `https:`.
- El host debe estar en `hosts` de alguna tienda (00 §5). Si no → `400 unsupported_store`.
- La ruta debe terminar en `/p` o `/p/`. Si no → `400 invalid_params` con el mensaje "La URL no es de una página de producto".
- `slug` = ruta sin `/` inicial y sin `/p` final, decodificada con `decodeURIComponent` y en minúsculas.
- `skuId`: del parámetro `skuId`, si existe y cumple `^\d{1,20}$`, quitando los ceros a la izquierda.
- Ignorar el resto de parámetros (como `utm_*`) y el fragmento.

### 3.2 Consultas (`queries.ts`)
Máximo **3 consultas por request**, para respetar el límite de 10 ms de CPU y las 50 subrequests:

1. **Producto y SKU seleccionado, con sus estadísticas:**
```sql
-- por URL
SELECT p.*, s.*, sc.*
FROM products p
JOIN skus s ON s.product_fk = p.id
LEFT JOIN price_stats sc ON sc.sku_fk = s.id
WHERE p.store_key = $1 AND p.link_text = $2
  AND ($3::text IS NULL OR s.sku_id = $3)
ORDER BY (s.sku_id = $3) DESC NULLS LAST, s.position
LIMIT 1;
-- por sku: WHERE s.store_key = $1 AND s.sku_id = $2
```
2. **Variantes** (solo si la tienda tiene `variants: true`): `SELECT sku_id, name, current_price, current_available FROM skus WHERE product_fk = $1 AND active ORDER BY position`.
3. **Serie y huecos**, en una sola consulta con dos CTEs:
   - `price_events` del SKU ordenados por `observed_at`;
   - huecos: tramos en `collector_runs` (`status='success'`) de la tienda donde la diferencia entre dos `finished_at` seguidos es mayor a 36 h, desde `tracking_since` hasta hoy.

Si el `skuId` de la URL no existe en ese producto, usar el de `position = 0`. Si el producto no existe → `404 not_tracked_yet`.

### 3.3 Armado de la respuesta
- Convertir los `NUMERIC` a `number` y redondear a 2 decimales.
- Fechas en ISO 8601 UTC con `Z`.
- `tracking_since` = `observed_at` del primer evento.
- `last_price_change_at` = `observed_at` del último evento.
- `current.checked_at` = `skus.last_checked_at`.
- `events` = lista de `events.generated.ts`, filtrada a los que coinciden con el rango de la serie.
- `stats` = `null` si no existe fila en `price_stats`.

---

## 4. Caché

1. Clave de caché: la URL **canónica** del request, con parámetros ordenados, solo `store`, `sku` y `url`, y dentro de `url` solo el slug y el `skuId`. Así, dos URLs con distintos `utm_` comparten la misma entrada.
2. Flujo: `caches.default.match(key)` → si está, devolverla. Si no, consultar la BD, construir la respuesta y `ctx.waitUntil(cache.put(key, resp.clone()))`.
3. Headers: 200 → `Cache-Control: public, max-age=3600`; 404 → `public, max-age=600`; errores → `no-store`.
4. **No hace falta purgar el caché tras cada recolección.** Se acepta un retraso de hasta 1 h, porque el recolector corre cada 6 h.

---

## 5. CORS y seguridad

- `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, OPTIONS`, `Access-Control-Max-Age: 86400`.
- Solo `GET` y `OPTIONS`; cualquier otro método → 405.
- Validar todos los parámetros (§3.1, y 00 §10 para `sku`). Nunca interpolar valores en el SQL: siempre consultas parametrizadas.
- El usuario de BD del Worker debe tener **solo permiso `SELECT`**. Usar el rol `worker_ro` que crea el agente 01 en `db/migrations/002_worker_ro.sql`, y configurar Hyperdrive con ese rol.
- No exponer errores internos: los detalles van a `console.error` (Workers Logs) y el cliente recibe `500 internal`.
- **Sin rate limiting propio en el MVP**, porque el caché y Cloudflare absorben el tráfico. Revisarlo si el uso se acerca a 100,000 requests/día.

---

## 6. Despliegue

- `.github/workflows/deploy-worker.yml`: al hacer push a `main` con cambios en `worker/**` o `config/**`: `npm ci`, generar `stores.generated.ts` y `events.generated.ts`, correr los tests y `wrangler deploy`.
- Secrets de GitHub: `CLOUDFLARE_API_TOKEN` (permiso "Edit Workers") y `CLOUDFLARE_ACCOUNT_ID`.
- El Hyperdrive se crea una sola vez, a mano, con la cadena de conexión de `worker_ro`. Documentar el comando en `worker/README.md`.
- URL final: `https://price-tracker-ni.<subdominio>.workers.dev`. Comunicarla a los agentes 03 y 04; ellos la reciben como variable de build `API_BASE_URL`.

---

## 7. Criterios de aceptación

- [ ] `GET /v1/history?url=https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p` devuelve el SKU `100397771`, con `variants: []`.
- [ ] `GET /v1/history?url=https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926` devuelve el SKU `2003926` y 2 variantes.
- [ ] La misma URL sin `skuId` devuelve el SKU con `position = 0` (`2003940`).
- [ ] Una URL con `?utm_source=x` usa la misma entrada de caché que sin ese parámetro.
- [ ] Un host ajeno → 400 `unsupported_store`; un slug que no existe → 404 `not_tracked_yet`.
- [ ] La respuesta cumple exactamente el esquema de 00 §10. Incluir un test contra un JSON Schema guardado en `worker/test/history.schema.json`.
- [ ] p95 < 300 ms con caché caliente y < 1.5 s con caché fría (Neon puede tardar al despertar).
- [ ] CPU por request < 10 ms (revisar en el dashboard de Workers).
- [ ] Los huecos aparecen en `gaps` cuando falta una corrida exitosa por más de 36 h (probar con un fixture).
