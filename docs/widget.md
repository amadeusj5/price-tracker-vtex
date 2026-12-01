# Widget

Gráfica de historial de precio en `packages/widget/`, compartida por la extensión y la landing. Es TypeScript sin framework, se dibuja dentro de un Shadow DOM propio (los estilos de la página no le afectan, ni los suyos a la página) y usa uPlot para la gráfica escalonada. Pesa ~80 KB minificado (~33 KB gzip) con uPlot incluido; el build falla si pasa de 85 KB.

## Uso

```ts
import { mountWidget } from '@price-tracker-vtex/widget';

const widget = mountWidget({ host, data: null, state: 'loading' });
widget.update({ data: response, state: 'ready' });
widget.destroy();
```

```ts
interface WidgetOptions {
  host: HTMLElement;                                  // contenedor; el widget crea su shadowRoot
  data: HistoryResponse | null;                       // respuesta de GET /v1/history
  state: 'loading' | 'ready' | 'not_tracked_yet' | 'error';
  livePrice?: { price: number; listPrice: number };   // precio leído de la página (extensión)
  onVariantChange?: (skuId: string) => void;          // con esto aparece el selector de variante (landing)
  onRetry?: () => void;                               // botón "Reintentar" del estado error
  locale?: string;                                    // por defecto, data.store.locale
  timeZone?: string;                                  // por defecto, data.store.timezone
}
```

- Tipos: `@price-tracker-vtex/widget/types` (widget y API) y `@price-tracker-vtex/widget/api-types` (solo API, sin DOM).
- Bundles: `npm run build -w @price-tracker-vtex/widget` genera `dist/widget.js` (ESM) y `dist/widget.iife.js` (global `PriceTrackerWidget`).

## Qué muestra

1. **Encabezado:** "Historial de precio" y, si se pasó `onVariantChange` y hay más de una variante, el selector de variante.
2. **Datos clave:** chips neutros, todos del mismo estilo. Cada uno aparece solo si su dato no es `null`:

   | Dato | Texto |
   |---|---|
   | `pct_vs_median_90d` | "+18% vs. su mediana de 90 días (C$3,400.00)" |
   | `pct_vs_min_all` | "8% sobre su mínimo histórico (C$3,100.00)", o "En su mínimo histórico" si es 0 |
   | `list_price_change_30d` | "El precio sin descuento subió 30% en los últimos 30 días"; solo si el cambio es de al menos 5 % |
   | `history_days` < 30 | "Historial de 12 días: las comparaciones serán más útiles con más datos" ("de 1 día", o "de menos de 1 día" el primer día) |

   Antes de esos chips van los del evento comercial, con "hoy" en la zona horaria de la tienda:

   | Cuándo | Texto |
   |---|---|
   | Un evento está en curso | "Black Friday 2026 · en curso (del 27 nov al 29 nov)" |
   | Terminó hace 7 días o menos | "Cyber Monday 2026 terminó ayer" / "… terminó hace 3 días" |

   Porcentajes redondeados a entero y con signo.

3. **Rangos:** 1 mes · 3 meses · 1 año · Todo. Por defecto 3 meses, o Todo si el historial tiene menos de 90 días.
4. **Gráfica escalonada:**
   - línea sólida: precio de venta, extendida hasta "ahora" con `current.price` (o `livePrice`);
   - línea punteada: precio sin descuento (`list_price`, el que la tienda muestra tachado junto al de venta y del que dice que sale el descuento), oculta donde es igual al precio;
   - bandas tenues: `events`;
   - zonas grises con la etiqueta "sin datos": `gaps`, donde la línea se corta;
   - tooltip con la fecha, el evento si lo hay y el precio de venta. Si la tienda muestra un precio sin descuento mayor, el precio lleva el descuento anunciado, en rojo como lo muestran las tiendas, y debajo va ese precio: "Precio: C$1,119.00 (-51%)" / "Sin descuento: C$2,299.13 (según tienda)". Al final, separado, "-35% vs. su precio anterior (C$1,724.35)", en rojo si es una baja: contra el último precio de venta, antes del de esa fecha, que se mantuvo al menos 3 días (los cambios de pocas horas no cuentan). Si ese precio anterior es igual, al centavo, al precio sin descuento, esa línea no aparece, porque repetiría el mismo porcentaje;
   - un punto donde termina la línea (el precio actual);
   - en rangos de 3 días o menos el eje muestra horas, y la fecha en cada medianoche.
5. **Panel de la gráfica**, a la derecha. En anchos menores de 640 px va debajo, tras el botón **Opciones de la gráfica**, abierto al inicio y plegable. Sus botones encienden y apagan cada capa:

   | Sección | Opción | En la gráfica | Valor |
   |---|---|---|---|
   | Precios | Precio (encendido al abrir), Precio sin descuento (apagado al abrir) | Sus líneas | Actual |
   | Referencias | Mediana 90 días (apagada al abrir), Mínimo histórico (encendido al abrir) | Línea horizontal punteada con su etiqueta | `stats` |
   | Eventos | Uno por evento de `events` | Resalta su banda | Sus días ("del 27 nov al 29 nov") |

   Solo un evento a la vez. Las opciones se reinician con cada producto.
6. **Cursor:** una línea vertical en la fecha del puntero, con esa fecha (y la hora en rangos de 30 días o menos) sobre el eje X. La línea horizontal y la etiqueta del eje Y se quedan en el valor de la gráfica en esa fecha (el precio, o el precio sin descuento si el precio está apagado), no en la altura del puntero; sobre un hueco no se muestran. Además, un punto en cada serie visible y el tooltip con sus valores. En pantallas táctiles se toca o arrastra sobre la gráfica.
7. **Estadísticas:** Actual · Mínimo · Máximo · Mediana 90 días ("—" si no hay dato).
8. **Pie:** "Rastreando desde {fecha}" · "Actualizado hace {X}" (`current.checked_at`) · "Último cambio hace {X}".

Si `livePrice` difiere de `current.price`, el último tramo usa `livePrice` y aparece la nota "Precio actual leído de la página".

| Estado | Qué se ve |
|---|---|
| `loading` | Esqueleto de carga |
| `ready` | El widget completo |
| `not_tracked_yet` | "Todavía no tenemos historial de este producto" |
| `error` (o `ready` sin datos) | "No pudimos cargar el historial" y el botón "Reintentar" |

**Formato:** moneda con `Intl.NumberFormat(store.locale, { style: 'currency', currency: store.currency })` ("C$3,360.00" en SINSA) y fechas, bandas de eventos y rangos en `store.timezone`, horario de verano incluido. Los textos son en español.

**Estilo de la tarjeta:** quien monta el widget puede ajustar su tarjeta con propiedades CSS en el `host`, que atraviesan el Shadow DOM: `--ptni-card-border`, `--ptni-card-radius`, `--ptni-card-padding`, `--ptni-card-margin` y `--ptni-card-shadow`. Sin ellas se ve como en la extensión (borde de 1 px, radio de 8 px). La landing las usa para que la gráfica tenga el mismo radio y sombra que sus tarjetas.

**Tamaño:** 100 % del contenedor, entre 320 y 900 px de ancho. La gráfica mide 260 px de alto en escritorio y 200 px en móvil.

**Accesibilidad:** contraste AA, controles navegables con teclado y un `aria-label` en la gráfica con el resumen de precios.

## Desarrollo

```sh
npm run dev -w @price-tracker-vtex/widget        # vista /dev.html con todos los fixtures
npm test -w @price-tracker-vtex/widget
npm run build -w @price-tracker-vtex/widget      # bundles y control de tamaño
```

`dev.html` permite elegir fixture, estado, precio en vivo, variantes, ancho y unos "estilos hostiles" para comprobar el aislamiento. `packages/widget/fixtures/index.ts` exporta `HISTORY_FIXTURES`: los de `fixtures/history/` más `list-price-jump.json` y `single-point.json`.
