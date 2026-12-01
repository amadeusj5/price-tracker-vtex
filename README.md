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
| `packages/widget/` | Gráfica compartida por la extensión y la landing |
| `extension/` | Extensión de Chrome |
| `landing/` | Página web para el celular |
| `config/` | Tiendas, eventos comerciales, textos públicos y ventanas de las estadísticas |
| `fixtures/history/` | Respuestas de ejemplo de la API |
| `scripts/` | Generación de configuración para TypeScript |
| `.github/workflows/` | Recolección, migraciones y despliegues |

## Desarrollo local

Requisitos: Node 20+ (Node 22.12+ para `wrangler`), Python 3.12+ y Docker para un Postgres local.

```sh
npm install
npm run gen:config         # config/*.yaml → */src/*.generated.ts
npm run check:fixtures     # valida fixtures/history contra los tipos de la API

# Postgres desechable para los tests
docker run -d --name ptni-worker-dev-pg -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=ptni_dev \
  -p 127.0.0.1:54329:5432 postgres:17-alpine

npm test -w @price-tracker-vtex/widget
npm test -w @price-tracker-vtex/extension
npm test -w landing
WORKER_TEST_PG_ADMIN_URL=postgres://postgres:dev@127.0.0.1:54329/ptni_dev npm test -w worker

cd collector && python -m venv .venv && .venv/bin/pip install -e ".[dev]"
TEST_DATABASE_URL=postgresql://postgres:dev@127.0.0.1:54329/<base desechable> .venv/bin/pytest
```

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
