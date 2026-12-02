# Base de datos

Postgres en Neon. El esquema vive en `db/migrations/` y `python -m collector migrate` aplica los archivos en orden, registrándolos en `schema_migrations`. Para cambiar el esquema se agrega una migración nueva; las existentes no se editan.

| Migración | Contenido |
|---|---|
| `001_init.sql` | Tablas, índices y las filas iniciales de `stores` |
| `002_worker_ro.sql` | Rol `worker_ro` de solo lectura para el Worker |
| `003_store_settings.sql` | `timezone` y `locale` en `stores` |
| `004_sku_images.sql` | `image_urls` en `skus` |
| `005_price_events_observed_at.sql` | Índice por `observed_at` en `price_events`, para los rangos del panel admin |

La tabla `stores` sigue a `config/stores.yaml`: `migrate`, `sync-stores` (antes de cada `analyze`) y cada `collect` actualizan sus filas, y una tienda quitada del archivo pasa a `active = false`.

## Tablas

| Tabla | Una fila por | Columnas clave |
|---|---|---|
| `stores` | Tienda | `key`, `name`, `country`, `currency`, `base_url`, `timezone`, `locale`, `active` |
| `products` | Producto de una tienda | `(store_key, product_id)` único, `link_text` (slug, único por tienda), `name`, `brand`, `category_path`, `first_seen_at`, `last_seen_at`, `active` |
| `skus` | Variante de un producto | `(store_key, sku_id)` único, `product_fk`, `position` (0 = variante por defecto), `current_price`, `current_list_price`, `current_available`, `last_checked_at`, `image_urls` (hasta 3 fotos), `active` |
| `price_events` | Cambio observado de un SKU | `(sku_fk, observed_at)` clave primaria, `price`, `list_price`, `available`, `run_id` |
| `collector_runs` | Corrida del recolector por tienda | `status` (`running`, `success`, `partial`, `failed`), contadores, `errors` (JSONB) |
| `price_stats` | SKU | Estadísticas calculadas (ver abajo) |

- `price_events` solo recibe una fila cuando el SKU es nuevo o cambia su precio, su precio sin descuento o su disponibilidad. Así el historial es una **función escalonada**: cada evento vale hasta el siguiente.
- `skus.current_*` guarda el último valor visto, que es contra lo que se compara en la siguiente corrida.
- `skus.last_checked_at` se actualiza en cada corrida que ve el SKU, cambie o no.
- El historial nunca se borra. Un producto o SKU que deja de aparecer en 3 corridas `success` seguidas de su tienda pasa a `active = false`, y vuelve a `true` si reaparece.

## Huecos de datos

Un hueco es un tramo en que no se midió el precio. Se calculan a partir de `collector_runs`, por tienda:

- Si entre dos corridas `success` seguidas pasan **más de 36 h**, ese tramo es un hueco.
- Si la última corrida `success` fue hace más de 36 h (o no hay ninguna), el hueco sigue abierto: va desde esa corrida (o desde el primer evento del SKU) hasta el momento de la consulta.
- Las corridas `partial`, `failed` y `running` no cierran huecos.

La gráfica pinta los huecos en gris con la etiqueta "sin datos" y nunca dibuja la línea de precio sobre ellos.

## Estadísticas (`price_stats`)

El job `analyze` las recalcula al final de cada corrida, para todos los SKUs activos, con un `INSERT … ON CONFLICT DO UPDATE` por zona horaria: los días se cuentan en la zona (`stores.timezone`) de cada tienda. Las ventanas vienen de `config/analysis.yaml`:

| Clave | Valor | Uso |
|---|---|---|
| `median_window_days` | 90 | Ventana de la mediana |
| `median_exclude_last_days` | 7 | Días recientes que no entran en la mediana |
| `list_price_recent_days` | 30 | Ventana reciente del precio sin descuento |
| `list_price_reference_days` | 90 | Ventana previa contra la que se compara |

**Serie diaria:** para cada día, el precio vigente al final del día, arrastrando el último evento. Solo cuentan los días en que la tienda tuvo una corrida `success`; los días de hueco se excluyen.

| Columna | Definición |
|---|---|
| `history_days` | Días desde el primer evento del SKU |
| `median_price_90d` | Mediana de la serie diaria de `price` en `[hoy − 97 d, hoy − 7 d]`; `NULL` si esa ventana no tiene días con datos |
| `pct_vs_median_90d` | `(precio actual − mediana) / mediana` |
| `min_price_all`, `max_price_all` | Mínimo y máximo de `price` en todo el historial |
| `min_price_90d` | Mínimo de `price` en los últimos 90 días |
| `pct_vs_min_all` | `(precio actual − mínimo histórico) / mínimo histórico` |
| `list_price_change_30d` | `(máximo de list_price en los últimos 30 d − mediana de list_price en [hoy − 120 d, hoy − 30 d]) / esa mediana`; `NULL` si la ventana previa no tiene datos |

Las proporciones se guardan como fracción en `NUMERIC(8,4)`: `0.1800` es +18 %. Se recortan a ±9999.9999 para que un precio absurdo no haga fallar el cálculo.

## Roles

| Rol | Quién lo usa | Permisos |
|---|---|---|
| Dueño de la base (el de `NEON_DATABASE_URL`) | Recolector, `analyze` y migraciones | Todos |
| `worker_ro` | Worker, a través de Hyperdrive | `SELECT` sobre todas las tablas, transacciones de solo lectura por defecto |

La contraseña de `worker_ro` no está en el repo: se define en Neon con `ALTER ROLE worker_ro WITH PASSWORD '…'`.
