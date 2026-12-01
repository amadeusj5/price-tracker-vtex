import { firstOfRun, priceBeforeEvent } from './events';
import { escapeHtml, startOfLocalDay, type Formatters } from './format';
import type { HistoryEvent, HistoryResponse } from './types';

const DAY_MS = 86_400_000;

/** What the chart draws; every product opens with the two price lines on and the rest off. */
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
  return { price: true, listPrice: true, median: false, minimum: false, event: null };
}

export interface EventComparison {
  event: HistoryEvent;
  /** The event's days, from local midnight to local midnight. */
  from: number;
  to: number;
  /** Price at the end of the day before the event (or before the first of back-to-back events). */
  before: number | null;
  beforeEvent: HistoryEvent;
  /** Lowest price in force at any moment of the event. */
  during: number | null;
}

/** The facts the chart shows when an event is selected: the price before it and the lowest price during it. */
export function eventComparison(data: HistoryResponse, index: number, timeZone: string): EventComparison | null {
  const event = data.events[index];
  if (!event) return null;
  const from = startOfLocalDay(event.start, timeZone);
  const to = startOfLocalDay(event.end, timeZone) + DAY_MS;

  const beforeEvent = firstOfRun(event, data.events);
  const before = priceBeforeEvent(data, beforeEvent, timeZone)?.price ?? null;

  const points = [...data.series].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  let during: number | null = null;
  let inForce: number | null = null;
  for (const point of points) {
    const t = Date.parse(point.t);
    if (t >= to) break;
    if (t <= from) {
      inForce = point.price;
      continue;
    }
    during = Math.min(during ?? point.price, point.price);
  }
  if (inForce !== null) during = Math.min(during ?? inForce, inForce);
  return { event, from, to, before, beforeEvent, during };
}

function lineButton(layer: LineLayer, label: string, value: string, pressed: boolean): string {
  return `<li><button type="button" class="layer" data-layer="${layer}" aria-pressed="${pressed}">
      <span class="swatch swatch-${layer}" aria-hidden="true"></span>
      <span class="layer-label">${escapeHtml(label)}</span>
      <span class="layer-value">${escapeHtml(value)}</span>
    </button></li>`;
}

export function panelHtml(
  data: HistoryResponse,
  layers: ChartLayers,
  currentPrice: number,
  timeZone: string,
  fmt: Formatters,
): string {
  const stats = data.stats;
  const prices = [
    lineButton('price', 'Precio', fmt.money(currentPrice), layers.price),
    lineButton('listPrice', "Precio 'antes'", fmt.money(data.current.list_price), layers.listPrice),
  ].join('');

  const references = [
    stats?.median_price_90d != null ? lineButton('median', 'Mediana 90 días', fmt.money(stats.median_price_90d), layers.median) : '',
    stats?.min_price_all != null ? lineButton('minimum', 'Mínimo histórico', fmt.money(stats.min_price_all), layers.minimum) : '',
  ].join('');

  const events = data.events
    .map((event, index) => {
      const comparison = eventComparison(data, index, timeZone);
      const facts = [
        comparison?.before != null ? `Antes ${fmt.money(comparison.before)}` : null,
        comparison?.during != null ? `durante ${fmt.money(comparison.during)}` : null,
      ].filter(Boolean);
      return `<li><button type="button" class="layer layer-event" data-event="${index}" aria-pressed="${layers.event === index}">
          <span class="swatch swatch-event" aria-hidden="true"></span>
          <span class="layer-label">${escapeHtml(event.name)}</span>
          ${facts.length ? `<span class="layer-value layer-value-wide">${escapeHtml(facts.join(' · '))}</span>` : ''}
        </button></li>`;
    })
    .join('');

  return `
    <aside class="panel" aria-label="Qué mostrar en la gráfica">
      <h3>Precios</h3>
      <ul>${prices}</ul>
      ${references ? `<h3>Referencias</h3><ul>${references}</ul>` : ''}
      ${events ? `<h3>Eventos</h3><ul>${events}</ul>` : ''}
    </aside>`;
}
