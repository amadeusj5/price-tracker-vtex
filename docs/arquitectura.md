# Arquitectura

Price Tracker VTEX guarda el historial de precios públicos de tiendas VTEX (hoy SINSA, Simán, Walmart y La Unión en Nicaragua, configuradas en `config/stores.yaml`) y lo muestra en una gráfica: dentro de la página del producto (extensión de Chrome) o pegando el enlace en una página web (landing).

```mermaid
flowchart LR
  vtex["Tiendas VTEX"] -->|catálogo por subcategoría| collector

  subgraph write["Escritura · GitHub Actions (lo lanza el cron del Worker)"]
    collector[Recolector Python] --> detector["Detector de cambios<br/>solo escribe cambios"]
    collector --> raw["NDJSON crudo<br/>artifact de Actions, 90 días"]
    stats[Estadísticas por SKU]
  end

  detector --> db[(Neon Postgres)]
  stats --> db

  subgraph read["Lectura · Cloudflare"]
    worker["Worker<br/>API + Cache API"]
  end

  db -->|Hyperdrive · rol de solo lectura| worker
  worker --> ext[Extensión de Chrome]
  worker --> landing[Landing · Netlify]
```

Solo el recolector y el cálculo de estadísticas escriben en la base de datos. El Worker se conecta con un rol de solo lectura.

## Componentes

| Carpeta | Qué es | Documentación |
|---|---|---|
| `collector/` | Recolector, detector de cambios y estadísticas (Python 3.12) | [recolector.md](recolector.md) |
| `db/migrations/` | Esquema de la base de datos (SQL versionado) | [base-de-datos.md](base-de-datos.md) |
| `worker/` | API de solo lectura en Cloudflare Workers (TypeScript) | [api.md](api.md) |
| `admin/` | Panel privado en otro Worker, detrás de Cloudflare Access: tiendas, collects, búsquedas y visitas | [admin.md](admin.md) |
| `packages/widget/` | Gráfica de historial, compartida por la extensión y la landing | [widget.md](widget.md) |
| `extension/` | Extensión de Chrome (Manifest V3) | [extension.md](extension.md) |
| `landing/` | Página web estática para el celular | [landing.md](landing.md) |
| `config/` | Tiendas, eventos comerciales y ventanas de las estadísticas | Este documento |
| `fixtures/history/` | Respuestas de ejemplo de `GET /v1/history` para desarrollo y tests | [api.md](api.md) |
| `scripts/gen-config.mjs` | Genera `*.generated.ts` desde `config/*.yaml` | Este documento |
| `.github/workflows/` | Recolección, migraciones y despliegues | [operacion.md](operacion.md) |

## Flujo de datos

1. Cada 6 h, `collect.yml` recorre el catálogo completo de cada tienda por la API pública de VTEX.
2. El detector compara cada SKU con su último valor y solo inserta una fila en `price_events` si cambió el precio, el precio sin descuento (`list_price`) o la disponibilidad.
3. Al terminar, `analyze` recalcula `price_stats` para todos los SKUs activos.
4. El Worker arma la respuesta de `GET /v1/history` con el producto, sus variantes, la serie de eventos, los huecos y las estadísticas, y la guarda en el caché de Cloudflare hasta que termina la siguiente corrida de la tienda.
5. La extensión y la landing piden esa respuesta y la dibujan con el widget.

## Servicios y límites gratuitos

| Servicio | Uso | Límite relevante |
|---|---|---|
| GitHub Actions | Recolector (lo lanzan los Cron Triggers del Worker), migraciones y despliegues | Gratis en repos públicos |
| Artifacts de Actions | NDJSON crudo de cada corrida | Retención de 90 días |
| Neon Postgres | Base de datos | 1 GB por proyecto, 100 CU-horas al mes; se suspende tras 5 min sin uso |
| Cloudflare Workers | API, panel admin y Cron Triggers que lanzan el recolector | 100,000 requests al día, 10 ms de CPU por request, 5 Cron Triggers por cuenta |
| Cloudflare Zero Trust (Access) | Login del panel admin, solo un correo | Gratis hasta 50 usuarios |
| Cloudflare Hyperdrive | Conexión del Worker a Neon | 100,000 consultas al día |
| Netlify | Hosting de la landing | Plan gratuito: 100 GB de transferencia y 300 minutos de build al mes; encabezados propios con `_headers` |

## Configuración

### Tiendas (`config/stores.yaml`)

Agregar una tienda VTEX es agregar una entrada; el código no cambia. `python -m collector probe <url>` revisa la tienda y escribe un borrador de la entrada (ver [operacion.md](operacion.md#agregar-una-tienda)).

| Campo | Significado |
|---|---|
| `key` | ID estable, usado en la base de datos y en la API (`sinsa_ni`, `siman_ni`) |
| `name` | Nombre que se muestra |
| `country` | Código ISO de dos letras; decide qué eventos de `events.yaml` aplican |
| `currency` | Código ISO de la moneda |
| `timezone` | Zona IANA: días de las estadísticas, de los eventos y fechas del widget |
| `locale` | Formato de moneda y fechas en el widget (`es-NI`) |
| `base_url` | Origen de la API de VTEX y de las URLs de producto |
| `hosts` | Hosts aceptados en las URLs de producto |
| `platform` | Hoy solo `vtex` |
| `variants` | `true` si un producto tiene varios SKUs (tallas, colores, tamaños) |
| `seller` | `first` (la oferta de la tienda, `sellers[0]`) o `cheapest` (el precio más bajo con stock, para marketplaces) |
| `sales_channel` | Si tiene valor, se envía como `sc=` en las búsquedas; `null` no lo envía |
| `logo_url` | Opcional, solo para la landing: logo de la tienda: una copia en `landing/public/logos/` (`/logos/<archivo>`) o una URL de un servidor de imágenes de VTEX (`*.vteximg.com.br` o `*.vtexassets.com`, los que permite la CSP). Sin él la tarjeta muestra la inicial |
| `logo_crop` | Opcional, solo para la landing: `left` o `right` muestra solo el símbolo al inicio o al final de un logo ancho, para que se lea en el círculo |
| `description` | Opcional, solo para la landing: una línea sobre qué vende la tienda, en su tarjeta |
| `active` | Si se recolecta. Una tienda quitada del archivo pasa a inactiva; su historial no se borra |
| `extension.gallery` | Opcional: selector de la galería de fotos. Sin él se usa el genérico de VTEX |
| `extension.anchor_closest` | Opcional: ancestro de la galería después del cual va el widget (cuando la galería está en una fila flex) |

### Eventos comerciales (`config/events.yaml`)

Lista de `name`, `start` y `end` (fechas `YYYY-MM-DD`) y, opcional, `countries` (códigos ISO); sin `countries` el evento aplica a todas las tiendas. Se dibujan como bandas en la gráfica de las tiendas de esos países, y durante cada evento y sus 7 días previos esas tiendas se recolectan cada 2 h en vez de cada 6 h. Las fechas se leen en la zona horaria de cada tienda.

### Textos públicos (`config/site.yaml`)

Nombre, descripción y enlace a la Chrome Web Store (`store_url`) de la extensión, y nombre de la barra superior (`brand`), título, encabezado, subtítulo, descripción para compartir productos de ejemplo (`example_urls`) y enlace de donaciones (`donate_url`) de la landing.

### Ventanas de las estadísticas (`config/analysis.yaml`)

Ver [base-de-datos.md](base-de-datos.md#estadísticas-price_stats).

### Archivos generados

`npm run gen:config` valida `stores.yaml`, `events.yaml` y `site.yaml` y escribe `stores.generated.ts` (Worker, extensión y landing), `events.generated.ts` (Worker y extensión) y `site.generated.ts` (extensión y landing). No se versionan: los builds y los tests los generan antes de compilar.

## Convenciones

- **Tiempos:** se guardan en UTC (`timestamptz`) y se muestran en la zona horaria de cada tienda.
- **Dinero:** `NUMERIC(12,2)` en la base de datos y número en el JSON. La moneda viene de la tienda.
- **SKU canónico:** el `itemId` de VTEX como string, sin ceros a la izquierda (`"100397771"`). El JSON-LD de las tiendas lo trae con ceros (`000100397771`) y se normaliza al leerlo.
- **Identidad:** un producto es `(store_key, product_id)` y un SKU es `(store_key, sku_id)`. Nunca se usa el SKU solo.
- **Slug:** el `linkText` de VTEX, igual a la ruta de la URL sin `/` inicial ni `/p` final.
- **Nombres:** se quitan los `&` y espacios iniciales que traen algunos productos de SINSA.
- **Idioma:** código e identificadores en inglés; textos visibles en español.
- **Solo hechos:** la API y el widget muestran números (mediana, mínimo, cambio del precio sin descuento) y nunca etiquetas de juicio como "oferta" o "buen precio". Los tests del Worker y del widget lo comprueban.
