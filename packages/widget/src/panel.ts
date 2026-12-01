import { eventDays } from './events';
import { escapeHtml, startOfLocalDay, type Formatters } from './format';
import type { HistoryResponse } from './types';

const DAY_MS = 86_400_000;

/** What the chart draws; every product opens with the sale price and its all-time minimum. */
export interface ChartLayers {
  price: boolean;
  listPrice: boolean;
  median: boolean;
  minimum: boolean;
  /** Index in data.events of the event being compared, or null. */
  event: number | null;
}

export type LineLayer = 'price' | 'listPrice' | 'median' | 'minimum';

export function defaultLayers(): ChartLayers {
  return { price: true, listPrice: false, median: false, minimum: true, event: null };
}

/** The selected event's days on the chart, from local midnight to local midnight. */
export function selectedEventBand(
  data: HistoryResponse,
  index: number | null,
  timeZone: string,
): { from: number; to: number } | null {
  const event = index === null ? undefined : data.events[index];
  if (!event) return null;
  return { from: startOfLocalDay(event.start, timeZone), to: startOfLocalDay(event.end, timeZone) + DAY_MS };
}

function lineButton(layer: LineLayer, label: string, value: string, pressed: boolean): string {
  return `<li><button type="button" class="layer" data-layer="${layer}" aria-pressed="${pressed}">
      <span class="swatch swatch-${layer}" aria-hidden="true"></span>
      <span class="layer-label">${escapeHtml(label)}</span>
      <span class="layer-value">${escapeHtml(value)}</span>
    </button></li>`;
}

/** `expanded` only matters below 640 px, where the panel folds behind a button; wider it is always open. */
export function panelHtml(
  data: HistoryResponse,
  layers: ChartLayers,
  currentPrice: number,
  timeZone: string,
  fmt: Formatters,
  expanded: boolean,
): string {
  const stats = data.stats;
  const prices = [
    lineButton('price', 'Precio', fmt.money(currentPrice), layers.price),
    lineButton('listPrice', 'Precio sin descuento', fmt.money(data.current.list_price), layers.listPrice),
  ].join('');

  const references = [
    stats?.median_price_90d != null ? lineButton('median', 'Mediana 90 días', fmt.money(stats.median_price_90d), layers.median) : '',
    stats?.min_price_all != null ? lineButton('minimum', 'Mínimo histórico', fmt.money(stats.min_price_all), layers.minimum) : '',
  ].join('');

  const events = data.events
    .map(
      (event, index) => `<li><button type="button" class="layer layer-event" data-event="${index}" aria-pressed="${layers.event === index}">
          <span class="swatch swatch-event" aria-hidden="true"></span>
          <span class="layer-label">${escapeHtml(event.name)}</span>
          <span class="layer-value layer-value-wide">${escapeHtml(eventDays(event, timeZone, fmt))}</span>
        </button></li>`,
    )
    .join('');

  return `
    <aside class="panel" aria-label="Qué mostrar en la gráfica" data-expanded="${expanded}">
      <button type="button" class="panel-toggle" aria-expanded="${expanded}" aria-controls="ptni-panel-body">
        Opciones de la gráfica
      </button>
      <div class="panel-body" id="ptni-panel-body">
        <h3>Precios</h3>
        <ul>${prices}</ul>
        ${references ? `<h3>Referencias</h3><ul>${references}</ul>` : ''}
        ${events ? `<h3>Eventos</h3><ul>${events}</ul>` : ''}
      </div>
    </aside>`;
}
