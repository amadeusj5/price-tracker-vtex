# Admin

Panel privado en `admin/`: un Worker aparte (`admin`) que sirve la página y su API. Es otro Worker, y no una ruta de `api`, porque Cloudflare Access protege un hostname `workers.dev` entero.

- URL: `https://admin.<subdominio>.workers.dev/`.
- Toda petición pasa primero por el Worker (`run_worker_first`), incluidos los archivos de `public/`. Sin `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD` responde 503; sin un JWT de Access válido, 403.
- `src/access.ts` valida `Cf-Access-Jwt-Assertion`: firma RS256 con las claves de `https://<equipo>.cloudflareaccess.com/cdn-cgi/access/certs` (en caché 1 h, se vuelven a pedir ante un `kid` desconocido), `aud`, `iss`, `exp`, `nbf` y `email`.
- Respuestas con `Cache-Control: private, no-store` y CSP `'self'`. La página arma el DOM solo con texto (`textContent`), nunca con HTML de la API.
- Lee Neon por la misma configuración de Hyperdrive que la API (rol `worker_ro`, solo `SELECT`). Las respuestas de `/api/*` se guardan 5 min en memoria del isolate (`src/cache.ts`): la Cache API no funciona en `workers.dev` y así una recarga no despierta Neon.

| Archivo | Qué hace |
|---|---|
| `src/index.ts` | Verificación de Access, rutas y cabeceras |
| `src/access.ts` | Validación del JWT de Access |
| `src/queries.ts` | Consultas a Neon |
| `src/types.ts` | Forma de las respuestas, compartida con la página |
| `web/` | La página (Vite + TypeScript, sin framework); `npm run build -w admin` la deja en `dist/` |

El próximo collect sale de las expresiones de `worker/src/schedule.ts` (en UTC, como las Cron Triggers) y de `config/events.yaml`, con la misma regla que el collector: un slot de evento recolecta las tiendas que están, en su día local, entre 7 días antes del evento y su último día. `src/cron.ts` solo entiende minutos y horas con `*`, listas, rangos y pasos; día, mes y día de la semana deben ser `*`.

Búsquedas y visitas responden `{ "configured": false }` sin los secrets de Cloudflare, o `{ "configured": true, "error": "…" }` si la API de Cloudflare falla; ese error no se guarda en caché. Las búsquedas guardan el SKU o el slug (`worker/src/usage.ts`): el nombre sale de `skus.sku_id` o `products.link_text` de la misma tienda.

Un run de GitHub creado al minuto :07 UTC se muestra como "Cron del Worker"; otro `workflow_dispatch`, como "A mano". Las variaciones de 200 % o más se marcan como posible error de precio en la tienda.

Un cambio de precio es un `price_event` cuyo `price` difiere del evento anterior del mismo SKU: el primer evento de un SKU y los que solo cambian `list_price` o `available` no cuentan. Los días son del calendario de Managua. Un SKU activo está "sin revisar" si su `last_checked_at` tiene más de 24 h.

## API

| Ruta | Respuesta |
|---|---|
| `GET /api/me` | `{ "email": "…" }` de quien inició sesión |
| `GET /api/stores` | Por tienda activa: productos y SKUs activos, productos nuevos en 7 días, alzas y bajas en 7 días, SKUs sin revisar, último run |
| `GET /api/changes?days=7\|30\|90[&store=]` | Alzas y bajas por día y las 6 mayores variaciones (por cambio relativo) del rango, cada una con el enlace a la página del SKU en su tienda (`/<slug>/p?skuId=`) |
| `GET /api/runs?page=N[&store=]` | Collects de 10 en 10, el más nuevo primero, con el total y, de los terminados en 7 días, cuántos, cuántos con éxito y la duración media |
| `GET /api/schedule` | Próxima ejecución que recolecta algo (hora, slot regular o de evento, tiendas), evento activo y siguiente evento |
| `GET /api/searches[?store=]` | Búsquedas de 30 días desde Analytics Engine (`price_tracker_searches`): por día y origen, por resultado y los 6 productos más buscados, con su nombre si está en el catálogo |
| `GET /api/visits` | Visitas de 30 días a la landing desde Web Analytics: páginas vistas y visitas por día, países, referrers, LCP, INP y CLS p75 |
| `GET /api/github-runs?page=N[&store=]` | Ejecuciones de `collect.yml` en GitHub, de 6 en 6: estado, origen (cron del Worker o a mano) y enlace. Con `store`, cada una trae además el job `collect (<store>)` de esa tienda (estado, inicio, fin, enlace) o `null` si el run no la incluyó: una llamada más a GitHub por run. Sin `GITHUB_TOKEN` responde `configured: false` |

`store` es la clave de una tienda de `config/stores.yaml` (`siman_ni`) y deja solo sus datos; sin él son todas. Otra clave responde `400`. En el panel la elige el selector de tiendas y queda en `?tienda=`.

Las de datos responden `{ "data": …, "generatedAt": "<ISO>" }`; `generatedAt` es cuándo se consultó Neon.

## Puesta en marcha

1. Deploy (`deploy-admin.yml` con cada push a `main` que toque `admin/` o `db/migrations/`). Usa los secrets de GitHub `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` y `HYPERDRIVE_ID`, los mismos de `deploy-worker.yml`. Sin los secrets de Access responde 503.
2. Zero Trust → crear la organización; el dominio queda en `<equipo>.cloudflareaccess.com`.
3. Workers & Pages → `admin` → Settings → Domains & Routes → `workers.dev` → activar Cloudflare Access. Crea una aplicación de Access para el hostname.
4. Zero Trust → Access → Applications → esa aplicación: política *Allow* solo con el correo propio; copiar el **Application Audience (AUD) Tag**.
5. Secrets:

```sh
cd admin
npx wrangler secret put ACCESS_TEAM_DOMAIN   # <equipo>.cloudflareaccess.com
npx wrangler secret put ACCESS_AUD
npx wrangler secret put GITHUB_TOKEN         # fine-grained, solo este repo, Actions: Read-only
npx wrangler secret put CF_ACCOUNT_ID
npx wrangler secret put CF_API_TOKEN           # token de cuenta con Account Analytics: Read
npx wrangler secret put WEB_ANALYTICS_SITE_TAG # el siteTag del sitio de la landing en Web Analytics
```

## Desarrollo

```sh
# Postgres desechable (el de README.md, otra base): los tests borran su esquema public
docker exec ptni-worker-dev-pg psql -U postgres -c "CREATE DATABASE ptni_admin_test"
ADMIN_TEST_PG_ADMIN_URL=postgres://postgres:dev@127.0.0.1:54329/ptni_admin_test npm test -w admin
npm run typecheck -w admin
npm run build -w admin
```
