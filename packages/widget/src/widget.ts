import { buildChips } from './chips';
import { buildDiscountRows } from './discount';
import { buildEventChips } from './events';
import { defaultLayers, panelHtml, selectedEventBand, type ChartLayers, type LineLayer } from './panel';
import { createChart, type ChartHandle } from './chart';
import { createFormatters, DEFAULT_LOCALE, DEFAULT_TIME_ZONE, escapeHtml, type Formatters } from './format';
import { defaultRange, RANGES, rangeWindow, type RangeKey } from './range';
import { buildSegments, clipBands, eventBands, hasLivePriceDifference } from './segments';
import { WIDGET_CSS } from './styles';
import type { HistoryResponse, WidgetHandle, WidgetOptions } from './types';

const MOBILE_BREAKPOINT = 600;
const CHART_HEIGHT_DESKTOP = 260;
const CHART_HEIGHT_MOBILE = 200;
const MIN_WIDTH = 320;
const MAX_WIDTH = 900;

/** Explicit options win; otherwise the store's own settings from the API. */
function localeOf(opts: WidgetOptions): string {
  return opts.locale ?? opts.data?.store.locale ?? DEFAULT_LOCALE;
}

function timeZoneOf(opts: WidgetOptions): string {
  return opts.timeZone ?? opts.data?.store.timezone ?? DEFAULT_TIME_ZONE;
}

export function mountWidget(initial: WidgetOptions): WidgetHandle {
  let opts: WidgetOptions = { ...initial };
  const host = opts.host;
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = WIDGET_CSS;
  const root = document.createElement('div');
  root.className = 'card';
  root.setAttribute('part', 'card');
  shadow.replaceChildren(style, root);

  let chart: ChartHandle | null = null;
  let chartBox: HTMLElement | null = null;
  let range: RangeKey | null = null;
  let rangeSkuKey: string | null = null;
  // What the chart shows; reset for each product, like the range.
  let layers: ChartLayers = defaultLayers();
  // Narrow screens can fold the panel; it opens expanded and stays as the person left it across re-renders.
  let panelExpanded = true;
  let destroyed = false;

  const resizeObserver =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          if (chart && chartBox) {
            const { width, height } = chartSize(chartBox);
            chart.setSize(width, height);
          }
        });

  function render(): void {
    destroyChart();
    const fmt = createFormatters(opts.data?.store.currency ?? 'NIO', localeOf(opts), timeZoneOf(opts));

    if (opts.state === 'loading') {
      root.setAttribute('aria-busy', 'true');
      root.innerHTML = skeletonHtml();
      return;
    }
    root.removeAttribute('aria-busy');

    if (opts.state === 'not_tracked_yet') {
      root.innerHTML = notTrackedHtml(opts, fmt);
      return;
    }
    if (opts.state === 'error' || !opts.data) {
      root.innerHTML = errorHtml();
      root.querySelector('.retry')?.addEventListener('click', () => opts.onRetry?.());
      return;
    }
    renderReady(opts.data, fmt);
  }

  function renderReady(data: HistoryResponse, fmt: Formatters): void {
    const now = Date.now();
    const skuKey = `${data.store.key}:${data.sku.sku_id}`;
    if (range === null || rangeSkuKey !== skuKey) {
      range = defaultRange(data.tracking_since, now);
      layers = defaultLayers();
      rangeSkuKey = skuKey;
    }

    root.innerHTML = readyHtml(data, opts, fmt, range, now, layers, panelExpanded);

    root.querySelector<HTMLButtonElement>('.panel-toggle')?.addEventListener('click', () => {
      panelExpanded = !panelExpanded;
      render();
      shadow.querySelector<HTMLButtonElement>('.panel-toggle')?.focus();
    });

    root.querySelectorAll<HTMLButtonElement>('.panel button[data-layer]').forEach((button) => {
      button.addEventListener('click', () => {
        const layer = button.dataset.layer as LineLayer;
        layers = { ...layers, [layer]: !layers[layer] };
        render();
        shadow.querySelector<HTMLButtonElement>(`.panel button[data-layer="${layer}"]`)?.focus();
      });
    });
    root.querySelectorAll<HTMLButtonElement>('.panel button[data-event]').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.dataset.event);
        layers = { ...layers, event: layers.event === index ? null : index };
        render();
        shadow.querySelector<HTMLButtonElement>(`.panel button[data-event="${index}"]`)?.focus();
      });
    });

    root.querySelectorAll<HTMLButtonElement>('.ranges button').forEach((button) => {
      button.addEventListener('click', () => {
        range = button.dataset.range as RangeKey;
        render();
        shadow.querySelector<HTMLButtonElement>(`.ranges button[data-range="${range}"]`)?.focus();
      });
    });

    const select = root.querySelector<HTMLSelectElement>('select.variant');
    select?.addEventListener('change', () => opts.onVariantChange?.(select.value));

    chartBox = root.querySelector<HTMLElement>('.chart');
    const tooltip = document.createElement('div');
    tooltip.className = 'tooltip';
    tooltip.hidden = true;
    tooltip.setAttribute('aria-hidden', 'true');
    if (!chartBox) return;

    const window = rangeWindow(range, data.tracking_since, now);
    const segments = buildSegments(data, window, opts.livePrice);
    const gapBands = segments.filter((segment) => segment.gap).map(({ from, to }) => ({ from, to }));
    if (!canDrawCanvas()) return;
    const { width, height } = chartSize(chartBox);
    chart = createChart(chartBox, {
      segments,
      window,
      events: clipBands(eventBands(data.events, timeZoneOf(opts)), window.from, window.to),
      gaps: gapBands,
      fmt,
      width,
      height,
      tooltip,
      layers,
      references: { median: data.stats?.median_price_90d ?? null, minimum: data.stats?.min_price_all ?? null },
      selectedEvent: selectedEventBand(data, layers.event, timeZoneOf(opts)),
    });
    resizeObserver?.observe(chartBox);
  }

  function destroyChart(): void {
    if (chartBox) resizeObserver?.unobserve(chartBox);
    chart?.destroy();
    chart = null;
    chartBox = null;
  }

  render();

  return {
    update(patch: Partial<WidgetOptions>) {
      if (destroyed) return;
      const { host: _ignoredHost, ...rest } = patch;
      opts = { ...opts, ...rest };
      render();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      destroyChart();
      resizeObserver?.disconnect();
      shadow.replaceChildren();
    },
  };
}

let canvasSupport: boolean | null = null;

/** Without a 2D canvas (e.g. a test DOM) the widget still renders everything except the chart. */
function canDrawCanvas(): boolean {
  if (canvasSupport === null) {
    try {
      canvasSupport = document.createElement('canvas').getContext('2d') !== null;
    } catch {
      canvasSupport = false;
    }
  }
  return canvasSupport;
}

function chartSize(box: HTMLElement): { width: number; height: number } {
  const measured = box.clientWidth || box.getBoundingClientRect().width || MIN_WIDTH;
  const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH - 34, Math.floor(measured)));
  const height = width < MOBILE_BREAKPOINT ? CHART_HEIGHT_MOBILE : CHART_HEIGHT_DESKTOP;
  return { width, height };
}

function skeletonHtml(): string {
  return `
    <h2>Historial de precio</h2>
    <p class="sr-only" role="status">Cargando historial de precio…</p>
    <div class="skeleton sk-line" style="width:70%"></div>
    <div class="skeleton sk-line" style="width:45%"></div>
    <div class="skeleton sk-chart"></div>`;
}

function notTrackedHtml(opts: WidgetOptions, fmt: Formatters): string {
  const live = opts.livePrice
    ? `<p class="live-note">Precio actual en la página: ${escapeHtml(fmt.money(opts.livePrice.price))}</p>`
    : '';
  return `
    <h2>Historial de precio</h2>
    <p class="message" role="status">Todavía no tenemos historial de este producto</p>
    ${live}`;
}

function errorHtml(): string {
  return `
    <h2>Historial de precio</h2>
    <p class="message" role="alert">No pudimos cargar el historial</p>
    <button type="button" class="retry">Reintentar</button>`;
}

function readyHtml(
  data: HistoryResponse,
  opts: WidgetOptions,
  fmt: Formatters,
  range: RangeKey,
  now: number,
  layers: ChartLayers,
  panelExpanded: boolean,
): string {
  const showLive = hasLivePriceDifference(data, opts.livePrice);
  const currentPrice = showLive && opts.livePrice ? opts.livePrice.price : data.current.price;
  const currentListPrice = showLive && opts.livePrice ? opts.livePrice.listPrice : data.current.list_price;
  const stats = data.stats;
  const money = (value: number | null | undefined) => (value === null || value === undefined ? '—' : fmt.money(value));

  const chips = [...buildEventChips(data, now, timeZoneOf(opts), fmt), ...buildChips(stats, fmt)]
    .map((text) => `<li class="chip">${escapeHtml(text)}</li>`)
    .join('');

  const discount = buildDiscountRows(data, currentPrice, currentListPrice, now, fmt)
    .map(
      (row) => `<div><dt>${escapeHtml(row.label)}</dt><dd><strong>${escapeHtml(row.value)}</strong>${
        row.detail ? ` <span>${escapeHtml(row.detail)}</span>` : ''
      }</dd></div>`,
    )
    .join('');

  const variantSelect =
    opts.onVariantChange && data.variants.length > 1
      ? `<label>
          <span class="sr-only">Variante</span>
          <select class="variant">${data.variants
            .map((variant) => {
              const price = variant.current_price === null ? '' : ` · ${fmt.money(variant.current_price)}`;
              const selected = variant.sku_id === data.sku.sku_id ? ' selected' : '';
              return `<option value="${escapeHtml(variant.sku_id)}"${selected}>${escapeHtml(variant.name + price)}</option>`;
            })
            .join('')}</select>
        </label>`
      : '';

  const rangeButtons = RANGES.map(
    (option) =>
      `<button type="button" data-range="${option.key}" aria-pressed="${option.key === range}">${option.label}</button>`,
  ).join('');

  const summaryParts = [`Precio actual ${fmt.money(currentPrice)}`];
  if (stats?.min_price_all != null) summaryParts.push(`mínimo ${fmt.money(stats.min_price_all)}`);
  if (stats?.max_price_all != null) summaryParts.push(`máximo ${fmt.money(stats.max_price_all)}`);
  const summary = `Gráfica del historial de precio. ${summaryParts.join('; ')}.`;

  const hasGaps = data.gaps.length > 0;
  const hasEvents = data.events.length > 0;

  return `
    <div class="header">
      <h2>Historial de precio</h2>
      ${variantSelect}
    </div>
    ${chips ? `<ul class="chips" aria-label="Datos clave">${chips}</ul>` : ''}
    ${discount ? `<dl class="discount" aria-label="Descuento">${discount}</dl>` : ''}
    ${showLive ? '<p class="live-note">Precio actual leído de la página</p>' : ''}
    <div class="ranges" role="group" aria-label="Rango de la gráfica">${rangeButtons}</div>
    <div class="chart-area">
      <div class="chart-column">
        <div class="chart" role="img" aria-label="${escapeHtml(summary)}"></div>
        ${
          hasEvents || hasGaps
            ? `<div class="legend" aria-hidden="true">
                ${hasEvents ? '<span class="l-event">Eventos</span>' : ''}
                ${hasGaps ? '<span class="l-gap">Sin datos</span>' : ''}
              </div>`
            : ''
        }
      </div>
      ${panelHtml(data, layers, currentPrice, timeZoneOf(opts), fmt, panelExpanded)}
    </div>
    <dl class="stats">
      <div><dt>Actual</dt><dd>${escapeHtml(fmt.money(currentPrice))}</dd></div>
      <div><dt>Mínimo</dt><dd>${escapeHtml(money(stats?.min_price_all))}</dd></div>
      <div><dt>Máximo</dt><dd>${escapeHtml(money(stats?.max_price_all))}</dd></div>
      <div><dt>Mediana 90 días</dt><dd>${escapeHtml(money(stats?.median_price_90d))}</dd></div>
    </dl>
    <p class="footer">
      Rastreando desde ${escapeHtml(fmt.date(data.tracking_since))} ·
      Actualizado ${escapeHtml(fmt.relative(data.current.checked_at, now))} ·
      Último cambio ${escapeHtml(fmt.relative(data.last_price_change_at, now))}
    </p>`;
}
