import uPlot from 'uplot';
import type { Formatters } from './format';
import { escapeHtml } from './format';
import { segmentAt, toChartData, visibleListPrice, type Segment, type TimeBand } from './segments';

export const COLORS = {
  price: '#1f4e8c',
  listPrice: '#57606a',
  grid: '#e6e8eb',
  axis: '#57606a',
  eventBand: 'rgba(31, 78, 140, 0.07)',
  gapBand: 'rgba(110, 118, 129, 0.18)',
  gapText: '#424a53',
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
}

export interface ChartHandle {
  setSize(width: number, height: number): void;
  destroy(): void;
}

export function createChart(container: HTMLElement, input: ChartInput): ChartHandle {
  const { segments, window, events, gaps, fmt, tooltip } = input;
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

  const opts: uPlot.Options = {
    width: input.width,
    height: input.height,
    padding: [12, 12, 0, 4],
    legend: { show: false },
    cursor: { y: false, points: { show: false }, drag: { x: false, y: false } },
    select: { show: false, left: 0, top: 0, width: 0, height: 0 },
    scales: {
      x: { time: true, range: () => [window.from / 1000, window.to / 1000] },
      y: { range: (_u, min, max) => paddedRange(min, max) },
    },
    axes: [
      {
        stroke: COLORS.axis,
        grid: { stroke: COLORS.grid, width: 1 },
        ticks: { show: false },
        values: (_u, splits) => dedupeLabels(splits.map((s) => fmt.dateShort(s * 1000))),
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
      { label: 'Precio', stroke: COLORS.price, width: 2, paths: stepped, spanGaps: false, points: { show: false } },
      {
        label: "Precio 'antes'",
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
      draw: [labelGaps],
      setCursor: [(u) => renderTooltip(u, segments, events, fmt, tooltip)],
    },
  };

  const chart = new uPlot(opts, data as uPlot.AlignedData, container);
  chart.over.appendChild(tooltip);
  chart.over.addEventListener('mouseleave', () => {
    tooltip.hidden = true;
  });

  return {
    setSize: (width, height) => chart.setSize({ width, height }),
    destroy: () => chart.destroy(),
  };
}

/** Short ranges produce several ticks on the same day; label only the first one. */
function dedupeLabels(labels: string[]): string[] {
  return labels.map((label, index) => (index > 0 && labels[index - 1] === label ? '' : label));
}

function paddedRange(min: number | null, max: number | null): uPlot.Range.MinMax {
  if (min === null || max === null) return [0, 1];
  const spread = max - min;
  const pad = spread > 0 ? spread * 0.12 : Math.max(1, Math.abs(max) * 0.05);
  return [Math.max(0, min - pad), max + pad];
}

function renderTooltip(u: uPlot, segments: Segment[], events: TimeBand[], fmt: Formatters, tooltip: HTMLElement): void {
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
    rows.push(`<div><span class="tt-key tt-price"></span>Precio: ${escapeHtml(fmt.money(segment.price))}</div>`);
    const listPrice = visibleListPrice(segment) ?? segment.listPrice;
    if (listPrice !== null) {
      rows.push(`<div><span class="tt-key tt-list"></span>Precio 'antes': ${escapeHtml(fmt.money(listPrice))}</div>`);
    }
    if (segment.available === false) rows.push('<div>No disponible</div>');
  }

  tooltip.innerHTML = rows.join('');
  tooltip.hidden = false;
  const overWidth = u.over.clientWidth;
  const tipWidth = tooltip.offsetWidth || 160;
  const x = left + 12 + tipWidth > overWidth ? left - tipWidth - 12 : left + 12;
  tooltip.style.transform = `translate(${Math.max(0, x)}px, 8px)`;
}
