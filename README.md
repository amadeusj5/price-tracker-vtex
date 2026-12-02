# Price Tracker VTEX

Historial de precios públicos de tiendas VTEX. Hoy rastrea SINSA, Simán, Walmart y La Unión en Nicaragua; cualquier tienda VTEX se agrega con una entrada en `config/stores.yaml`. Un recolector recorre el catálogo completo de cada tienda cada 6 horas y guarda cada cambio de precio. El historial se ve en una gráfica:

- **Extensión de Chrome:** aparece debajo de las fotos en la página de cada producto.
- **Landing:** [price-tracker-vtex.netlify.app](https://price-tracker-vtex.netlify.app/), para pegar el enlace de un producto desde el celular.

La gráfica muestra el precio de venta y el precio sin descuento que anuncia la tienda, con la mediana de 90 días, el mínimo y el máximo históricos y los tramos sin datos.

## Cómo funciona

```mermaid
flowchart TD
  stores["Tiendas VTEX<br/>API pública"] -->|cada 6 h · GitHub Actions| collector[Recolector]
  collector -->|solo los cambios| db[(Neon Postgres)]
  stats[Estadísticas por SKU] --> db
  db -->|Hyperdrive · solo lectura| worker["Worker de Cloudflare<br/>API + caché"]
  worker --> ext[Extensión de Chrome]
  worker --> landing[Landing · Netlify]
```

Solo se guardan los cambios: una fila por SKU cada vez que cambia su precio, su precio sin descuento o su disponibilidad. Detalle en [docs/arquitectura.md](docs/arquitectura.md).

## Estructura

| Carpeta | Contenido |
|---|---|
| `collector/` | Recolector, detector de cambios y estadísticas (Python) |
| `db/migrations/` | Esquema de la base de datos |
| `worker/` | API de solo lectura (Cloudflare Workers) |
| `admin/` | Panel privado detrás de Cloudflare Access ([docs/admin.md](docs/admin.md)) |
| `packages/widget/` | Gráfica compartida por la extensión y la landing |
| `extension/` | Extensión de Chrome |
| `landing/` | Página web para el celular |
| `config/` | Tiendas, eventos comerciales, textos públicos y ventanas de las estadísticas |
| `fixtures/history/` | Respuestas de ejemplo de la API |
| `scripts/` | Generación de configuración para TypeScript |
| `.github/workflows/` | Recolección, migraciones y despliegues |

## Desarrollo local

Node 22.12+ (`.tool-versions`), Python 3.12+, Docker. Sin secretos.

```sh
npm install
npm run gen:config
```

### Datos, API, landing y extensión en local

```sh
# Postgres
docker run -d --name ptni-worker-dev-pg -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=ptni_dev \
  -p 127.0.0.1:54329:5432 postgres:17-alpine
docker exec ptni-worker-dev-pg psql -U postgres -c "CREATE DATABASE ptni_local"
export DATABASE_URL=postgresql://postgres:dev@127.0.0.1:54329/ptni_local

# Datos: esquema, catálogos de las tiendas (3–7 min c/u; --max-leaves N para una muestra) y estadísticas
cd collector && python -m venv .venv && .venv/bin/pip install -e ".[dev]"
.venv/bin/python -m collector migrate
for s in sinsa_ni siman_ni walmart_ni launion_ni; do .venv/bin/python -m collector collect --store $s --out-dir out; done
.venv/bin/python -m collector analyze
cd ..

# API en :8787 sobre esa base (local, sin cuenta de Cloudflare)
CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=$DATABASE_URL npm run dev -w worker

# Landing y extensión contra la API local (localhost:8787 por defecto)
npm run dev -w landing
npm run build -w @price-tracker-vtex/extension            # cargar extension/dist en chrome://extensions
```

Volver a correr `collect` agrega los cambios de precio al historial. `db/fixtures/dev_seed.sql` carga una muestra en lugar de recolectar. Simán bloquea algunas IPs.

### Tests

```sh
npm run check:fixtures
npm test -w @price-tracker-vtex/widget
npm test -w @price-tracker-vtex/extension
npm test -w landing
WORKER_TEST_PG_ADMIN_URL=postgres://postgres:dev@127.0.0.1:54329/ptni_dev npm test -w worker
cd collector && TEST_DATABASE_URL=postgresql://postgres:dev@127.0.0.1:54329/<desechable> .venv/bin/pytest
```

Los tests del Worker y del recolector borran el esquema: usar solo bases desechables.

## Documentación

| Documento | Tema |
|---|---|
| [arquitectura.md](docs/arquitectura.md) | Componentes, flujo de datos, servicios, configuración y convenciones |
| [base-de-datos.md](docs/base-de-datos.md) | Tablas, huecos de datos y estadísticas |
| [recolector.md](docs/recolector.md) | Recorrido de VTEX, normalización, detección de cambios y comandos |
| [api.md](docs/api.md) | Endpoints, respuesta, errores y caché |
| [widget.md](docs/widget.md) | Uso del widget y qué muestra |
| [extension.md](docs/extension.md) | Cómo detecta el producto, dónde inserta el widget e instalación |
| [landing.md](docs/landing.md) | Flujo, validación de enlaces y build |
| [operacion.md](docs/operacion.md) | Workflows, secrets, montaje desde cero, agregar una tienda y mantenimiento |
