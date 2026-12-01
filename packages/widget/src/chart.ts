import uPlot from 'uplot';
import type { Formatters } from './format';
import { escapeHtml, formatSignedPct } from './format';
import type { ChartLayers } from './panel';
import { advertisedDiscount, previousPriceAt, samePrice, type PriceRun } from './discount';
import { segmentAt, toChartData, type Segment, type TimeBand } from './segments';

export const COLORS = {
  price: '#1f4e8c',
  listPrice: '#57606a',
  grid: '#e6e8eb',
  axis: '#57606a',
  eventBand: 'rgba(31, 78, 140, 0.07)',
  eventSelected: 'rgba(31, 78, 140, 0.16)',
  gapBand: 'rgba(110, 118, 129, 0.18)',
  gapText: '#424a53',
  median: '#8250df',
  minimum: '#1a7f37',
  crosshair: 'rgba(31, 35, 40, 0.35)',
};

export interface ChartInput {
  segments: Segment[];
  window: { from: number; to: number };
  events: TimeBand[];
  gaps: TimeBand[];
  fmt: Formatters;
  width: number;
  height: number;
  tooltip: HTMLElement;
  layers: ChartLayers;
  /** Sale-price runs of the whole history, so the tooltip can name the previous price even before the window. */
  runs: PriceRun[];
  references: { median: number | null; minimum: number | null };
  /** The event chosen in the panel, drawn as a stronger band. */
  selectedEvent: { from: number; to: number } | null;
}

export interface ChartHandle {
  setSize(width: number, height: number): void;
  destroy(): void;
}

export function createChart(container: HTMLElement, input: ChartInput): ChartHandle {
  const { segments, window, events, gaps, fmt, tooltip, layers, runs, references, selectedEvent } = input;
  const median = layers.median ? references.median : null;
  const minimum = layers.minimum ? references.minimum : null;
  const data = toChartData(segments);
  const stepped = uPlot.paths.stepped!({ align: 1 });

  const fillBands = (u: uPlot, bands: TimeBand[], color: string) => {
    const ctx = u.ctx;
    const { top, height } = u.bbox;
    ctx.save();
    ctx.fillStyle = color;
    for (const band of bands) {
      const left = u.valToPos(band.from / 1000, 'x', true);
      const right = u.valToPos(band.to / 1000, 'x', true);
      ctx.fillRect(left, top, Math.max(1, right - left), height);
    }
    ctx.restore();
  };

  const labelGaps = (u: uPlot) => {
    const ctx = u.ctx;
    ctx.save();
    ctx.fillStyle = COLORS.gapText;
    ctx.font = `${Math.round(11 * uPlot.pxRatio)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const gap of gaps) {
      const left = u.valToPos(gap.from / 1000, 'x', true);
      const right = u.valToPos(gap.to / 1000, 'x', true);
      if (right - left < 36 * uPlot.pxRatio) continue;
      ctx.fillText('sin datos', (left + right) / 2, u.bbox.top + 6 * uPlot.pxRatio);
    }
    ctx.restore();
  };

  const label = (u: uPlot, text: string, x: number, y: number, color: string, align: CanvasTextAlign) => {
    // Outlined text instead of a box, so the label never hides the lines underneath.
    const ctx = u.ctx;
    ctx.save();
    ctx.font = `600 ${Math.round(11 * uPlot.pxRatio)}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'bottom';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3 * uPlot.pxRatio;
    ctx.strokeStyle = '#ffffff';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  };

  // Horizontal reference lines (median, all-time minimum), labelled at the right edge.
  const drawReferences = (u: uPlot) => {
    const right = u.bbox.left + u.bbox.width;
    const lines: Array<[number | null, string, string]> = [
      [median, COLORS.median, `Mediana ${median === null ? '' : fmt.moneyShort(median)}`],
      [minimum, COLORS.minimum, `Mínimo ${minimum === null ? '' : fmt.moneyShort(minimum)}`],
    ];
    for (const [value, color, text] of lines) {
      if (value === null) continue;
      const y = u.valToPos(value, 'y', true);
      const ctx = u.ctx;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5 * uPlot.pxRatio;
      ctx.setLineDash([6 * uPlot.pxRatio, 4 * uPlot.pxRatio]);
      ctx.beginPath();
      ctx.moveTo(u.bbox.left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.restore();
      // Clear of the dot that marks the current price at the right edge.
      label(u, text, right - 12 * uPlot.pxRatio, y - 4 * uPlot.pxRatio, color, 'right');
    }
  };

  const highlightEvent = (u: uPlot) => {
    if (selectedEvent) fillBands(u, [selectedEvent], COLORS.eventSelected);
  };

  // A dot where the price line ends (now), so a short history does not read as a line running off the chart.
  const markCurrentPrice = (u: uPlot) => {
    if (!layers.price) return;
    const prices = u.data[1];
    let index = prices.length - 1;
    while (index >= 0 && prices[index] == null) index--;
    if (index < 0) return;
    const radius = 4.5 * uPlot.pxRatio;
    const ring = 2 * uPlot.pxRatio;
    // Kept inside the plot: the canvas clips anything drawn past its right edge.
    const rightEdge = u.bbox.left + u.bbox.width - radius - ring;
    const x = Math.min(u.valToPos(u.data[0][index], 'x', true), rightEdge);
    const y = u.valToPos(prices[index] as number, 'y', true);
    const ctx = u.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius + ring, 0, 2 * Math.PI);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fillStyle = COLORS.price;
    ctx.fill();
    ctx.restore();
  };

  const opts: uPlot.Options = {
    width: input.width,
    height: input.height,
    padding: [12, 24, 0, 4], // room on the right for the end dot and the last time label
    legend: { show: false },
    cursor: {
      x: true,
      // The horizontal line is ours: it snaps to the chart's value, not to the pointer (see moveAxisLabels).
      y: false,
      points: { show: true, size: 8, width: 2, fill: '#ffffff' },
      drag: { x: false, y: false },
    },
    select: { show: false, left: 0, top: 0, width: 0, height: 0 },
    scales: {
      x: { time: true, range: () => [window.from / 1000, window.to / 1000] },
      // Reference lines must stay inside the chart even when they lie outside the prices.
      y: { range: (_u, min, max) => paddedRange(...extend(min, max, [median, minimum])) },
    },
    axes: [
      {
        stroke: COLORS.axis,
        grid: { stroke: COLORS.grid, width: 1 },
        ticks: { show: false },
        values: (_u, splits) => xLabels(splits, window, fmt),
        space: 70,
        size: 36,
      },
      {
        stroke: COLORS.axis,
        grid: { stroke: COLORS.grid, width: 1 },
        ticks: { show: false },
        values: (_u, splits) => splits.map((s) => fmt.moneyShort(s)),
        size: 72,
      },
    ],
    series: [
      {},
      { label: 'Precio', show: layers.price, stroke: COLORS.price, width: 2, paths: stepped, spanGaps: false, points: { show: false } },
      {
        label: 'Precio sin descuento',
        show: layers.listPrice,
        stroke: COLORS.listPrice,
        width: 1.5,
        dash: [5, 4],
        paths: stepped,
        spanGaps: false,
        points: { show: false },
      },
    ],
    hooks: {
      drawAxes: [
        (u) => {
          fillBands(u, events, COLORS.eventBand);
          fillBands(u, gaps, COLORS.gapBand);
        },
      ],
      draw: [labelGaps, highlightEvent, drawReferences, markCurrentPrice],
      setCursor: [
        (u) => renderTooltip(u, segments, events, fmt, tooltip, layers, runs),
        (u) => moveAxisLabels(u, axisLabels, window, fmt, segments, layers),
      ],
    },
  };

  const axisLabels = { x: axisLabel('axis-label-x'), y: axisLabel('axis-label-y'), line: axisLabel('cursor-hline') };
  const chart = new uPlot(opts, data as uPlot.AlignedData, container);
  chart.over.appendChild(tooltip);
  chart.root.append(axisLabels.x, axisLabels.y, axisLabels.line);
  const hideCursorLabels = () => {
    tooltip.hidden = true;
    axisLabels.x.hidden = true;
    axisLabels.y.hidden = true;
    axisLabels.line.hidden = true;
  };
  chart.over.addEventListener('mouseleave', hideCursorLabels);
  bindTouch(chart, hideCursorLabels);

  return {
    setSize: (width, height) => chart.setSize({ width, height }),
    destroy: () => chart.destroy(),
  };
}

const SHORT_WINDOW_MS = 3 * 86_400_000;

/**
 * Up to 3 days: hours, with the date at each local midnight, so every grid line has a label.
 * Longer: dates, labelling only the first tick of each day.
 */
function xLabels(splits: number[], window: { from: number; to: number }, fmt: Formatters): string[] {
  if (window.to - window.from <= SHORT_WINDOW_MS) {
    return splits.map((s) => {
      const time = fmt.time(s * 1000);
      return time === '00:00' ? fmt.dateShort(s * 1000) : time;
    });
  }
  return dedupeLabels(splits.map((s) => fmt.dateShort(s * 1000)));
}

/** Short ranges produce several ticks on the same day; label only the first one. */
function dedupeLabels(labels: string[]): string[] {
  return labels.map((label, index) => (index > 0 && labels[index - 1] === label ? '' : label));
}

function extend(min: number | null, max: number | null, values: Array<number | null>): [number | null, number | null] {
  let low = min;
  let high = max;
  for (const value of values) {
    if (value === null) continue;
    low = low === null ? value : Math.min(low, value);
    high = high === null ? value : Math.max(high, value);
  }
  return [low, high];
}

function axisLabel(className: string): HTMLDivElement {
  const element = document.createElement('div');
  element.className = `axis-label ${className}`;
  element.hidden = true;
  element.setAttribute('aria-hidden', 'true');
  return element;
}

/**
 * Date on the X axis under the vertical line; on the Y axis, the chart's own value at that date (the price, or the
 * crossed-out price when the price line is off), with a horizontal line at that height. Nothing on Y over a gap.
 */
function moveAxisLabels(
  u: uPlot,
  labels: { x: HTMLElement; y: HTMLElement; line: HTMLElement },
  window: { from: number; to: number },
  fmt: Formatters,
  segments: Segment[],
  layers: ChartLayers,
): void {
  const left = u.cursor.left ?? -1;
  if (left < 0) {
    labels.x.hidden = true;
    labels.y.hidden = true;
    labels.line.hidden = true;
    return;
  }
  const plotLeft = u.bbox.left / uPlot.pxRatio;
  const plotTop = u.bbox.top / uPlot.pxRatio;
  const plotWidth = u.bbox.width / uPlot.pxRatio;
  const plotHeight = u.bbox.height / uPlot.pxRatio;
  const t = u.posToVal(left, 'x') * 1000;
  const withTime = window.to - window.from <= SHORT_WINDOW_MS * 10;
  labels.x.textContent = withTime ? `${fmt.date(t)} ${fmt.time(t)}` : fmt.date(t);
  labels.x.hidden = false;
  labels.x.style.left = `${plotLeft + left}px`;
  labels.x.style.top = `${plotTop + plotHeight}px`;

  const segment = segmentAt(segments, t);
  const value = !segment ? null : layers.price ? segment.price : layers.listPrice ? segment.listPrice : null;
  if (value === null) {
    labels.y.hidden = true;
    labels.line.hidden = true;
    return;
  }
  const y = u.valToPos(value, 'y');
  labels.y.textContent = fmt.money(value);
  labels.y.hidden = false;
  labels.y.style.left = `${plotLeft}px`;
  labels.y.style.top = `${plotTop + y}px`;
  labels.line.hidden = false;
  labels.line.style.left = `${plotLeft}px`;
  labels.line.style.top = `${plotTop + y}px`;
  labels.line.style.width = `${plotWidth}px`;
}

/** Touch: tap or drag across the chart to move the cursor; vertical swipes still scroll the page. */
function bindTouch(u: uPlot, hide: () => void): void {
  const move = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (!touch) return;
    const rect = u.over.getBoundingClientRect();
    const left = Math.min(Math.max(touch.clientX - rect.left, 0), rect.width);
    const top = Math.min(Math.max(touch.clientY - rect.top, 0), rect.height);
    u.setCursor({ left, top });
  };
  u.over.style.touchAction = 'pan-y';
  u.over.addEventListener('touchstart', move, { passive: true });
  u.over.addEventListener('touchmove', move, { passive: true });
  u.over.addEventListener('touchend', () => {
    u.setCursor({ left: -10, top: -10 });
    hide();
  });
}

function paddedRange(min: number | null, max: number | null): uPlot.Range.MinMax {
  if (min === null || max === null) return [0, 1];
  const spread = max - min;
  const pad = spread > 0 ? spread * 0.12 : Math.max(1, Math.abs(max) * 0.05);
  return [Math.max(0, min - pad), max + pad];
}

function renderTooltip(
  u: uPlot,
  segments: Segment[],
  events: TimeBand[],
  fmt: Formatters,
  tooltip: HTMLElement,
  layers: ChartLayers,
  runs: PriceRun[],
): void {
  const left = u.cursor.left ?? -1;
  if (left < 0) {
    tooltip.hidden = true;
    return;
  }
  const t = u.posToVal(left, 'x') * 1000;
  const segment = segmentAt(segments, t);
  if (!segment) {
    tooltip.hidden = true;
    return;
  }

  const rows: string[] = [`<div class="tt-date">${escapeHtml(fmt.date(t))}</div>`];
  const eventNames = events.filter((band) => band.from <= t && t < band.to).map((band) => band.name ?? '');
  for (const name of eventNames) rows.push(`<div class="tt-event">${escapeHtml(name)}</div>`);

  if (segment.price === null) {
    rows.push(`<div>${segment.gap ? 'Sin datos' : 'Aún sin historial'}</div>`);
  } else {
    const price = `<strong>${escapeHtml(fmt.money(segment.price))}</strong>`;
    const discount = advertisedDiscount(segment.price, segment.listPrice);
    const previous = previousPriceAt(runs, t);
    // When the price without discount is the one it actually sold at before, a second percentage would repeat the first.
    const listIsPrevious = discount !== null && previous !== null && samePrice(previous.price, segment.listPrice!);

    if (discount !== null && segment.listPrice !== null) {
      rows.push(
        `<div><span class="tt-key tt-price"></span>Precio: ${price} <span class="tt-discount">(${formatSignedPct(discount)})</span></div>`,
      );
      rows.push(`<div class="tt-note">Sin descuento: ${escapeHtml(fmt.money(segment.listPrice))} (según tienda)</div>`);
    } else {
      rows.push(`<div><span class="tt-key tt-price"></span>Precio: ${price}</div>`);
    }

    if (previous && !listIsPrevious) {
      const ratio = (segment.price - previous.price) / previous.price;
      const change = ratio < 0 ? `<span class="tt-discount">${formatSignedPct(ratio)}</span>` : formatSignedPct(ratio);
      rows.push(`<div class="tt-note tt-prev">${change} vs. su precio anterior (${escapeHtml(fmt.money(previous.price))})</div>`);
    }
    if (segment.available === false) rows.push('<div>No disponible</div>');
  }

  tooltip.innerHTML = rows.join('');
  tooltip.hidden = false;
  const overWidth = u.over.clientWidth;
  const tipWidth = tooltip.offsetWidth || 160;
  const preferred = left + 12 + tipWidth > overWidth ? left - tipWidth - 12 : left + 12;
  const x = Math.min(Math.max(0, preferred), Math.max(0, overWidth - tipWidth));
  tooltip.style.transform = `translate(${x}px, 8px)`;
}
