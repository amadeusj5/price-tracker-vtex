# Recolector

Paquete Python (`collector/`) que recorre el catálogo de cada tienda por la API pública de VTEX, escribe solo los cambios de precio en Postgres, guarda el JSON crudo de cada corrida y calcula las estadísticas. Es el único componente que escribe en la base de datos.

| Módulo | Qué hace |
|---|---|
| `config.py` | Lee `config/*.yaml` |
| `vtex.py` | Cliente VTEX: árbol de categorías, paginación, división de hojas grandes, reintentos |
| `normalize.py` | Limpieza y validación de productos y SKUs |
| `collect.py` | Una corrida completa de una tienda |
| `db.py` | Migraciones, carga con `COPY`, upserts y detección de cambios |
| `analysis.py` | Cálculo de `price_stats` |
| `archive.py` | NDJSON.gz con la respuesta cruda |
| `devseed.py` | Exporta una muestra real a `db/fixtures/dev_seed.sql` |
| `probe.py` | Revisa una tienda VTEX y arma el borrador de su entrada en `stores.yaml` |
| `main.py` | Línea de comandos |

## Recorrido de VTEX

| Uso | Request |
|---|---|
| Árbol de categorías | `GET {base_url}/api/catalog_system/pub/category/tree/4` |
| Productos de una subcategoría | `GET {base_url}/api/catalog_system/pub/products/search?fq=C:/{dep}/{cat}/{sub}/&_from={a}&_to={b}` |
| Total de una consulta | Encabezado `resources: 0-49/2027`: el número después de `/` |

1. Del árbol se toman todas las subcategorías finales (hojas), con su ruta completa de IDs. El filtro `fq=C:` necesita la ruta completa: con solo el ID de la hoja, VTEX responde vacío.
2. Cada hoja se pagina de 50 en 50. La primera página ya trae el total en `resources`. VTEX responde 206 en las páginas parciales y se trata como éxito.
3. VTEX no acepta `_from` mayor a 2500, así que una consulta alcanza como máximo 2,550 resultados. Una hoja con más de 2,400 productos se divide por rangos de precio (`fq=P:[a TO b]`, con los espacios como `%20`): bisección con cortes en `x.xx5`, empezando en el precio más alto. La suma de las partes debe dar el total de la hoja. Una porción indivisible de hasta 2,550 productos se descarga entera; si pasa de eso se anota `split_unresolvable` en los errores de la corrida.
4. En Simán un producto puede estar en varias hojas: se quitan los duplicados por `product_id`.
5. El canal de venta (`sc`) solo se envía en las búsquedas si la tienda tiene `sales_channel`. Simán responde 401 si se envía, así que en las cuatro tiendas es `null`.

Volumen de una corrida completa: SINSA ~435 hojas y ~44 mil productos; Simán ~1,200 hojas, ~20 mil productos y ~61 mil SKUs. Son unas 2,600 peticiones y tarda ~7 min en Actions.

### Cortesía y resiliencia

- `User-Agent: PriceTrackerVTEX/0.1 (+<URL del repo>)`.
- Como máximo 4 peticiones en paralelo por tienda, con una pausa aleatoria de 300–750 ms entre peticiones.
- Ante 429, 5xx o timeout (20 s): hasta 3 reintentos, con esperas de 1, 4 y 10 s más una variación aleatoria.
- Si fallan 10 hojas seguidas, se aborta la tienda.

### Estado de la corrida

| Estado | Cuándo |
|---|---|
| `success` | Todas las hojas se recolectaron |
| `partial` | Fallaron menos del 5 % de las hojas, o la corrida se limitó con `--leaf` o `--max-leaves` |
| `failed` | Fallaron más hojas, o se activó el corte por 10 fallas seguidas. El comando sale con código 1 y GitHub manda su correo de falla |

Solo las corridas `success` cuentan para la regla de inactividad y para cerrar huecos.

## Normalización

| Destino | Origen VTEX | Regla |
|---|---|---|
| `products.product_id` | `productId` | string |
| `products.link_text` | `linkText` | sin cambios |
| `products.name` | `productName` | se quitan `&` y espacios iniciales |
| `products.brand` | `brand` | `NULL` si viene vacío |
| `products.category_path` | `categories[0]` | la ruta más profunda |
| `skus.sku_id` | `items[i].itemId` | string sin ceros a la izquierda |
| `skus.name` | `items[i].name` | se quitan `&` y espacios iniciales |
| `skus.ean` | `items[i].ean` | `NULL` si viene vacío |
| `skus.position` | índice `i` | 0 = variante por defecto |
| `skus.image_urls` | `items[i].images[].imageUrl` | las 3 primeras `https://`; se reemplazan en cada corrida y no generan eventos |
| `price` | `items[i].sellers[s].commertialOffer.Price` | `s` según `seller` (ver abajo) |
| `list_price` | `…commertialOffer.ListPrice` | si es 0 o menor que `price`, se usa `price` |
| `available` | `AvailableQuantity > 0` | `99999` es un valor de relleno de VTEX; solo significa "disponible" |

- La búsqueda de VTEX devuelve también los productos sin stock, con su precio. Se guardan con `available = false`.
- Un SKU sin stock que llega con `Price = 0` conserva su último precio conocido; si es nuevo y nunca tuvo precio, no se escribe evento.
- Se descarta de la corrida, y se anota en los errores, un SKU disponible con precio ≤ 0, con precio mayor a C$10,000,000, sin nombre o sin vendedor.
- **Vendedor** (`seller` en `stores.yaml`): `first` usa `sellers[0]`, la oferta de la tienda, y anota la advertencia `several_sellers` si el SKU tiene más vendedores; `cheapest` usa el precio más bajo entre los vendedores con stock.

## Detección de cambios

Por tienda y corrida:

1. Se crea la fila en `collector_runs` con `status = 'running'`.
2. Se recolecta el catálogo y se escribe el NDJSON.gz crudo en `out/`.
3. En una transacción:
   - `COPY` de productos y SKUs a tablas temporales;
   - upsert de `products` y `skus` (`last_seen_at`, `last_checked_at`, `active = true`);
   - `INSERT` en `price_events` solo para los SKUs nuevos o con un cambio en `price`, `list_price` o `available` respecto de `skus.current_*`;
   - actualización de `skus.current_*`;
   - si la corrida es `success`, se desactivan los productos y SKUs que no aparecieron en las últimas 3 corridas `success`.
4. Se cierra la fila de `collector_runs` con los contadores y el estado.

Volver a correr no duplica nada: la clave primaria `(sku_fk, observed_at)` y la comparación contra `current_*` lo impiden.

## Línea de comandos

```sh
cd collector
python -m venv .venv && .venv/bin/pip install -e ".[dev]"     # Python 3.12+

export DATABASE_URL=postgresql://…
python -m collector migrate                                  # aplica db/migrations/*.sql y sincroniza stores
python -m collector sync-stores                              # la tabla stores sigue a config/stores.yaml
python -m collector collect --store sinsa_ni                 # corrida completa de una tienda
python -m collector collect --store siman_ni --max-leaves 3  # muestra: queda como partial
python -m collector collect --store sinsa_ni --leaf /11/88/406/   # una hoja (se puede repetir)
python -m collector analyze                                  # recalcula price_stats
python -m collector list-stores                              # tiendas activas, en JSON (matriz del workflow)
python -m collector list-stores --in-event-window            # solo las que están en un evento de su país o sus 7 días previos
python -m collector probe https://www.tienda.com             # revisa una tienda VTEX e imprime un borrador de su entrada
python -m collector dev-seed                                 # exporta una muestra a db/fixtures/dev_seed.sql
```

`collect` acepta además `--out-dir` (carpeta del NDJSON, por defecto `out/`) y `--split-threshold` (umbral de división, para pruebas).

## Tests

```sh
TEST_DATABASE_URL=postgresql://postgres:dev@127.0.0.1:54329/ptni_collector_test .venv/bin/pytest
```

`TEST_DATABASE_URL` debe apuntar a una base desechable: los tests la vacían. Sin esa variable se saltan los tests que usan base de datos. Los tests del cliente VTEX y de la normalización usan respuestas reales guardadas en `tests/fixtures/vtex/`.
