# Price Tracker NI

Historial público de precios para SINSA y Simán Nicaragua. Solo rastrea y muestra hechos: sin alertas, cuentas ni veredictos.

- Contratos y contexto: [`docs/00-contexto-y-contratos.md`](docs/00-contexto-y-contratos.md) (gana sobre los demás docs).
- Handoffs: [`01` recolector](docs/01-recolector-y-analisis.md) · [`02` worker](docs/02-worker-api.md) · [`03` widget y extensión](docs/03-extension-chrome.md) · [`04` landing](docs/04-landing-page.md).

## Estructura

| Carpeta | Contenido | Dueño |
|---|---|---|
| `config/` | `stores.yaml`, `events.yaml`, `analysis.yaml` | contrato (00 §5, §9) |
| `db/migrations/` | SQL versionado | agente 01 |
| `collector/` | Recolector, detector de cambios y estadísticas (Python) | agente 01 |
| `worker/` | API de lectura (Cloudflare Worker) | agente 02 |
| `packages/widget/` | Widget de la gráfica; `src/types.ts` es el contrato de 00 §10–§11 | agente 03 |
| `extension/` | Extensión de Chrome MV3 | agente 03 |
| `landing/` | Landing para Cloudflare Pages | agente 04 |
| `fixtures/history/` | Respuestas de ejemplo de `GET /v1/history` | compartido |
| `scripts/` | Utilidades compartidas | — |

## Configuración generada

```sh
npm install
npm run gen:config      # config/*.yaml → */src/{stores,events}.generated.ts (no se versionan)
npm run check:fixtures  # valida fixtures/history/*.json contra packages/widget/src/types.ts
```
