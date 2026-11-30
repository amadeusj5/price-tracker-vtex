# 01 · Recolector, detector de cambios y estadísticas

> **Requisito previo:** leer `00-contexto-y-contratos.md`. Este agente es dueño de `collector/`, `db/migrations/` y `.github/workflows/collect.yml`.
> **Prioridad máxima:** el historial no se puede reconstruir después. Pon el recolector en producción lo antes posible, aunque las estadísticas lleguen más tarde.

---

## 1. Responsabilidad

1. Recorrer **todo el catálogo** de cada tienda en `config/stores.yaml` usando la API pública de VTEX.
2. Normalizar y limpiar los datos.
3. **Escribir solo los cambios** de precio, precio "antes" o disponibilidad en `price_events`, y actualizar siempre `last_checked_at`.
4. Registrar cada corrida en `collector_runs`.
5. Guardar el JSON crudo de cada corrida como artifact de GitHub Actions, con retención de 90 días.
6. Al final de cada corrida, recalcular `price_stats`.

Es el **único** componente que escribe en la base de datos.

---

## 2. Stack

- **Python 3.12**, `httpx` (asíncrono), `psycopg` 3 (con `COPY`), `pyyaml`, `pydantic` para validar las respuestas de VTEX.
- **dlt es opcional.** En el diseño se eligió "Python + dlt". Úsalo solo si simplifica la paginación. La detección de cambios es SQL propio (§5), no la hace dlt.
- Gestor de dependencias: `uv` o `pip-tools`, con versiones fijadas.
- Tests: `pytest`, con fixtures JSON reales guardados de ambas tiendas.

Estructura sugerida:
```
collector/
├── pyproject.toml
├── src/collector/
│   ├── config.py        # carga stores.yaml y events.yaml
│   ├── vtex.py          # cliente VTEX: árbol, paginación, reintentos
│   ├── normalize.py     # limpieza y mapeo a modelos
│   ├── db.py            # COPY a tabla temporal + upsert y detección de cambios
│   ├── analysis.py      # cálculo de price_stats (SQL)
│   ├── archive.py       # NDJSON.gz para el artifact
│   └── main.py          # CLI: collect --store <key> | analyze | migrate
└── tests/
```

---

## 3. Extracción desde VTEX

### 3.1 Endpoints (públicos, sin autenticación)
| Uso | Request |
|---|---|
| Árbol de categorías | `GET {base_url}/api/catalog_system/pub/category/tree/4` |
| Productos de una subcategoría | `GET {base_url}/api/catalog_system/pub/products/search?fq=C:/{dep}/{cat}/{sub}/&_from={a}&_to={b}` |
| Total de una consulta | Header de respuesta `resources: 0-49/2027` (el número después de `/` es el total) |

- Las respuestas exitosas pueden venir con **HTTP 206**; trátalo como éxito.
- Cada página trae como máximo **50 productos**: `_to - _from ≤ 49`.
- **Construir el `fq` de categoría con la ruta completa de IDs**, como `fq=C:/12/45/310/`. Con solo el ID de la subcategoría (`fq=C:310`), la respuesta viene vacía; lo verificamos.
- **No enviar `sc`.** Simán responde 401 si se envía.

### 3.2 Algoritmo de recorrido
```
para cada tienda:
  árbol = GET category/tree/4
  hojas = todas las subcategorías sin hijos, con su ruta de IDs /dep/cat/sub/
  para cada hoja (con concurrencia ≤ 4 por tienda):
     total = header 'resources' de una consulta con _from=0&_to=0
     si total == 0: saltar
     si total > 2,400: dividir la hoja (§3.3)
     paginar de 50 en 50 hasta llegar a total
  quitar duplicados por product_id (en Simán un producto puede estar en varias hojas)
```
Volumen de referencia: SINSA tiene 435 hojas y 43,990 productos; Simán tiene 568 hojas con productos y ~20 mil. En total son ~1,300 páginas por corrida completa.

### 3.3 Hojas grandes (pendiente de verificar el límite exacto)
VTEX limita cada consulta a una ventana de unos 2,500 resultados. Hoy ninguna hoja la pasa: la más grande es la de cerámica de SINSA, con 2,027. Aun así, implementa la división:
1. Primero por marca: obtener las marcas con `/api/catalog_system/pub/facets/search/?map=c,c,c` o, si no funciona, por rangos de precio con `fq=P:[0 TO 500]`, `fq=P:[500 TO 2000]`, etc.
2. Comprobar que la suma de las partes sea igual al total de la hoja. Si no coincide, registrar el error en `collector_runs.errors`.
3. **Verificar** el límite real haciendo una consulta con `_from=2450&_to=2499` y otra con `_from=2500&_to=2549` sobre una hoja grande o una búsqueda amplia. Documentar el resultado en este archivo.

### 3.4 Cortesía y resiliencia
- Header `User-Agent: PriceTrackerNI/0.1 (+https://github.com/<repo>)`.
- Pausa de 300–750 ms aleatoria entre requests, como máximo **4 en paralelo por tienda**.
- Reintentos ante 429, 5xx y timeouts: hasta 3, con espera exponencial (1 s, 4 s, 10 s) más una variación aleatoria. Timeout de 20 s por request.
- **Circuit breaker:** si fallan 10 hojas seguidas, se aborta la tienda y la corrida queda `failed`. Si fallan menos del 5% de las hojas, queda `partial`; con 0 fallos, `success`.
- Horarios: las corridas a las 00:00, 06:00, 12:00 y 18:00 UTC equivalen a las 18:00, 00:00, 06:00 y 12:00 en Managua.

### 3.5 Pendiente: productos sin stock
**Verificar** si la búsqueda devuelve productos con `AvailableQuantity = 0` o si los oculta.
- **Si los oculta:** un producto que no aparece no significa que lo hayan retirado. No escribas un evento con precio 0. Aplica la regla de inactividad de §5.3.
- **Si los devuelve:** registra `available=false` con el último precio que viene en la API.

---

## 4. Normalización

| Campo destino | Origen VTEX | Regla |
|---|---|---|
| `products.product_id` | `productId` | string |
| `products.link_text` | `linkText` | sin cambios |
| `products.name` | `productName` | `re.sub(r'^[&\s]+', '', name).strip()` |
| `products.brand` | `brand` | `None` si viene vacío |
| `products.category_path` | `categories[0]` | la ruta más profunda |
| `skus.sku_id` | `items[i].itemId` | string sin ceros a la izquierda |
| `skus.name` | `items[i].name` | igual que el nombre del producto: quitar `&` inicial |
| `skus.ean` | `items[i].ean` | `None` si viene vacío |
| `skus.position` | índice `i` | 0 = variante por defecto |
| `price` | `items[i].sellers[0].commertialOffer.Price` | **Descartar el SKU de esta corrida si es ≤ 0** y anotarlo en los errores |
| `list_price` | `…commertialOffer.ListPrice` | Si es menor que `price` o es 0, usar `price` |
| `available` | `AvailableQuantity > 0` | `99999` es un valor de relleno; solo significa "disponible" |

**Validaciones (no escribir y anotar en errores):** precio mayor a C$10,000,000; nombre vacío; SKU sin vendedor.
**Vendedor:** usar `sellers[0]`. Ambas tiendas tienen un único vendedor (`1`). Si aparece otro, anotarlo como advertencia.

---

## 5. Detector de cambios (escritura en BD)

### 5.1 Flujo por tienda y corrida
1. `INSERT INTO collector_runs (... status='running')` → obtener `run_id`.
2. Extraer todo el catálogo a memoria (o a disco en NDJSON si pasa de 200 MB).
3. Abrir una transacción:
   - `COPY` de productos y SKUs a tablas temporales (`tmp_products`, `tmp_skus`).
   - Upsert de `products` (actualizar nombre, marca, `last_seen_at = now()` y `active = true`).
   - Upsert de `skus` (lo mismo, más `last_checked_at = run_started_at`).
   - Insertar en `price_events` solo los SKUs nuevos o con cambios (§5.2).
   - Actualizar `skus.current_*` con los valores nuevos.
4. Actualizar `collector_runs` con los contadores, `finished_at` y el estado final.
5. Escribir el NDJSON.gz crudo para el artifact.

### 5.2 SQL de detección (referencia)
```sql
INSERT INTO price_events (sku_fk, observed_at, price, list_price, available, run_id)
SELECT s.id, :run_started_at, t.price, t.list_price, t.available, :run_id
FROM tmp_skus t
JOIN skus s ON s.store_key = t.store_key AND s.sku_id = t.sku_id
WHERE s.current_price IS NULL                         -- SKU nuevo
   OR s.current_price      IS DISTINCT FROM t.price
   OR s.current_list_price IS DISTINCT FROM t.list_price
   OR s.current_available  IS DISTINCT FROM t.available
ON CONFLICT (sku_fk, observed_at) DO NOTHING;          -- volver a correr no duplica
```
Después: `UPDATE skus SET current_price = t.price, … , last_checked_at = :run_started_at FROM tmp_skus t WHERE …`.

**Idempotencia:** si se vuelve a correr la misma corrida, no se escribe nada nuevo. La clave primaria `(sku_fk, observed_at)` y la comparación contra `current_*` lo garantizan.

### 5.3 Productos y SKUs que desaparecen
- No aparecen en una corrida exitosa: no se toca `last_seen_at`.
- No aparecen en **3 corridas `success` seguidas** de su tienda: `active = false`. **Nunca se borra el historial.**
- Si vuelven a aparecer: `active = true` y se reanuda el historial normalmente.
- Si la corrida terminó `failed` o `partial`, no se cuenta para la regla de inactividad.

---

## 6. Estadísticas (`price_stats`)

Se ejecutan al final de cada corrida exitosa, como un paso aparte del mismo workflow, y se recalculan para todos los SKUs activos con SQL.

**Decisión (opción B): solo hechos.** No se calculan veredictos ni etiquetas como "oferta" o "engañoso". El widget muestra los números y el usuario decide. Las ventanas van en `config/analysis.yaml`:

```yaml
median_window_days: 90          # ventana para la mediana de precio
median_exclude_last_days: 7     # no contar la última semana (posible promo actual)
list_price_recent_days: 30      # ventana reciente para el precio "antes"
list_price_reference_days: 90   # ventana previa de comparación para el precio "antes"
```

### Definiciones
1. **Serie diaria:** para cada día, el precio vigente al final del día, arrastrando el último evento hacia adelante. Solo cuentan los días en que la tienda tuvo cobertura (una corrida `success` ese día). Los días de hueco se excluyen.
2. **`history_days`:** días desde el primer evento del SKU.
3. **`median_price_90d`:** mediana (`percentile_cont(0.5)`) de la serie diaria de `price` en `[hoy-97d, hoy-7d]`. Si esa ventana no tiene ningún día con datos → `NULL`. Con poco historial se calcula igual con lo que haya; el widget avisa cuando `history_days < 30`.
4. **`pct_vs_median_90d`:** `(current_price - median_price_90d) / median_price_90d`.
5. **`min_price_all`, `max_price_all`, `min_price_90d`:** sobre `price_events`.
6. **`pct_vs_min_all`:** `(current_price - min_price_all) / min_price_all`.
7. **`list_price_change_30d`:** `(máx. list_price en los últimos 30 d - mediana de list_price en [hoy-120d, hoy-30d]) / esa mediana`. `NULL` si la ventana previa no tiene datos.

Hacer el cálculo con un solo `INSERT … ON CONFLICT (sku_fk) DO UPDATE` basado en CTEs. Probar con ~100 mil SKUs: debe tardar menos de 2 min en Neon.

**Casos de prueba obligatorios:**
- (a) Precio constante → `pct_vs_median_90d = 0`, `pct_vs_min_all = 0`, `list_price_change_30d = 0`.
- (b) Baja del 20 % hoy, tras 90 días estables → `pct_vs_median_90d = -0.20`.
- (c) El precio "antes" sube un 30 % dos semanas antes de Black Friday y el precio de venta queda igual → `list_price_change_30d ≈ 0.30` y `pct_vs_median_90d ≈ 0`.
- (d) SKU con 10 días de historial → `history_days = 10`, `median_price_90d` calculada con esos días (los últimos 7 excluidos) o `NULL` si no queda ninguno.
- (e) SKU con un hueco de 5 días en la ventana → los días del hueco no entran en la mediana.

## 7. GitHub Actions (`.github/workflows/collect.yml`)

```yaml
name: collect
on:
  schedule:
    - cron: '0 */6 * * *'        # cada 6 h (UTC)
  workflow_dispatch: {}
concurrency: { group: collect, cancel-in-progress: false }
jobs:
  collect:
    strategy:
      fail-fast: false
      matrix: { store: [sinsa_ni, siman_ni] }   # generar desde stores.yaml si se prefiere
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version: '3.12' }
      - run: pip install -e collector
      - run: python -m collector collect --store ${{ matrix.store }}
        env: { DATABASE_URL: ${{ secrets.NEON_DATABASE_URL }} }
      - uses: actions/upload-artifact@v4
        with:
          name: raw-${{ matrix.store }}-${{ github.run_id }}
          path: out/raw-${{ matrix.store }}.ndjson.gz
          retention-days: 90
  analyze:
    needs: collect
    if: always()
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version: '3.12' }
      - run: pip install -e collector
      - run: python -m collector analyze
        env: { DATABASE_URL: ${{ secrets.NEON_DATABASE_URL }} }
```

- **Modo Black Friday:** durante las ventanas de `events.yaml`, más los 7 días previos, agregar el cron `'0 */2 * * *'`. Es más simple dejar ese cron fijo y que el script salga sin hacer nada fuera de esas fechas.
- **Migraciones:** `python -m collector migrate` aplica `db/migrations/*.sql` en orden, con una tabla `schema_migrations`. Ejecutarlas en un workflow manual `migrate.yml`.
- **Avisos de fallo:** basta con el correo automático de GitHub cuando falla un workflow. No construir otras notificaciones.
- **Riesgo de los 60 días:** GitHub desactiva los workflows programados en un repo público tras 60 días sin actividad. **Verificar** si un commit automático semanal hecho por el workflow (por ejemplo, actualizar `status/last-run.json`) cuenta como actividad. Si no cuenta, dejar documentado que hay que hacer un commit manual cada mes y medio.

### Secrets
| Secret | Uso |
|---|---|
| `NEON_DATABASE_URL` | Conexión a Neon (string con pooler, `sslmode=require`) |

---

## 8. Criterios de aceptación

- [ ] Una corrida completa de SINSA recolecta ≥ 43,000 productos y una de Simán ≥ 19,000 (± variación natural del catálogo), en menos de 30 min cada una.
- [ ] Al volver a correr inmediatamente, `events_written = 0`.
- [ ] Cambiar a mano `current_price` de un SKU en la BD hace que la siguiente corrida escriba exactamente 1 evento para ese SKU.
- [ ] `last_checked_at` se actualiza en todos los SKUs vistos, aunque no cambien.
- [ ] Ningún producto guarda un nombre con `&` al inicio.
- [ ] Ningún evento con `price ≤ 0`.
- [ ] El artifact NDJSON.gz se sube en cada corrida.
- [ ] `price_stats` existe para todos los SKUs activos tras el job `analyze`, y los 5 casos de prueba de §6 pasan.
- [ ] Este documento queda actualizado con las verificaciones pendientes (§3.3, §3.5 y §7).

## 9. Entregables
- `db/migrations/001_init.sql` (esquema de 00 §8), con el seed de `stores` tomado de `stores.yaml`.
- `db/migrations/002_worker_ro.sql`: rol `worker_ro` con solo `SELECT` sobre todas las tablas, que usará el Worker (doc 02 §5). La contraseña no va en el repo: se define en Neon.
- El paquete `collector/` con tests.
- `.github/workflows/collect.yml` y `migrate.yml`.
- `config/analysis.yaml`.
- Un fixture con ~50 SKUs reales (incluyendo variantes de Simán) que los agentes 02, 03 y 04 puedan cargar en una BD de desarrollo: `db/fixtures/dev_seed.sql`.
