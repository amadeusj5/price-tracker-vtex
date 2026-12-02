import './styles.css';
import { api, ApiFailure, type ChangesData, type RunRow, type RunsData, type StoreSummary } from './api';
import { formatAgo, formatChange, formatDateTime, formatDay, formatDuration, formatInteger, formatMoney, formatSeconds } from './format';

type RunStatus = RunRow['status'];

const STATUS_LABEL: Record<RunStatus, string> = { success: 'Éxito', partial: 'Parcial', failed: 'Falló', running: 'En curso' };
const STATUS_ICON: Record<RunStatus, string> = { success: '✓', partial: '!', failed: '×', running: '…' };
const CHANGE_RANGES = [7, 30, 90];

// Builds DOM nodes with text only: nothing from the API is ever parsed as HTML.
function el(tag: string, className?: string, ...children: (Node | string)[]): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`#${id} is missing from index.html`);
  return node;
}

function statusChip(status: RunStatus): HTMLElement {
  const icon = el('span', undefined, STATUS_ICON[status]);
  icon.setAttribute('aria-hidden', 'true');
  return el('span', `chip chip-${status}`, icon, STATUS_LABEL[status]);
}

function cell(content: Node | string, className?: string): HTMLElement {
  return el('td', className, content);
}

function renderKpis(stores: StoreSummary[], changesWeek: { drops: number; rises: number }): void {
  const sum = (pick: (store: StoreSummary) => number) => stores.reduce((total, store) => total + pick(store), 0);
  const kpis: [string, string, string][] = [
    ['Productos activos', formatInteger(sum((s) => s.productsActive)), `${stores.length} tiendas`],
    ['SKUs activos', formatInteger(sum((s) => s.skusActive)), 'variantes con precio'],
    ['Productos nuevos', formatInteger(sum((s) => s.productsNew7d)), 'en 7 días'],
    [
      'Cambios de precio',
      formatInteger(changesWeek.drops + changesWeek.rises),
      `${formatInteger(changesWeek.drops)} bajadas · ${formatInteger(changesWeek.rises)} subidas en 7 días`,
    ],
    ['Sin revisar >24 h', formatInteger(sum((s) => s.skusStale)), 'SKUs activos'],
  ];
  byId('kpis').replaceChildren(
    ...kpis.map(([label, value, sub]) => el('div', 'kpi', el('span', 'kpi-label', label), el('span', 'kpi-value', value), el('span', 'muted', sub))),
  );
}

function renderStores(stores: StoreSummary[]): void {
  byId('stores').replaceChildren(
    ...stores.map((store) =>
      el(
        'tr',
        undefined,
        cell(el('strong', undefined, store.name)),
        cell(formatInteger(store.productsActive), 'right'),
        cell(formatInteger(store.skusActive), 'right'),
        cell(formatInteger(store.productsNew7d), 'right'),
        cell(formatInteger(store.priceDrops7d), 'right drop'),
        cell(formatInteger(store.priceRises7d), 'right rise'),
        cell(formatInteger(store.skusStale), store.skusStale > 0 ? 'right stale' : 'right'),
        cell(store.lastRun ? el('span', undefined, statusChip(store.lastRun.status), ' ', formatDateTime(store.lastRun.startedAt)) : '—'),
      ),
    ),
  );
}

function renderRuns({ summary, runs }: RunsData, storeNames: Map<string, string>): void {
  const rate = summary.finished7d > 0 ? Math.round((summary.successful7d / summary.finished7d) * 100) : null;
  const parts = [
    rate === null ? 'Sin collects terminados en 7 días' : `Tasa de éxito 7 días: ${rate} %`,
    summary.averageDurationSeconds7d === null ? '' : `duración media ${formatSeconds(summary.averageDurationSeconds7d)}`,
  ].filter(Boolean);
  byId('runs-summary').textContent = parts.join(' · ');

  byId('runs').replaceChildren(
    ...runs.map((run) =>
      el(
        'tr',
        undefined,
        cell(formatDateTime(run.startedAt)),
        cell(storeNames.get(run.storeKey) ?? run.storeKey),
        cell(statusChip(run.status)),
        cell(formatDuration(run.startedAt, run.finishedAt) ?? '—', 'right'),
        cell(`${formatInteger(run.categoriesOk)}/${formatInteger(run.categoriesOk + run.categoriesFail)}`, 'right'),
        cell(formatInteger(run.productsSeen), 'right'),
        cell(formatInteger(run.eventsWritten), 'right'),
        cell(formatInteger(run.errorCount), run.errorCount > 0 ? 'right stale' : 'right'),
      ),
    ),
  );
}

function renderChanges({ daily, movers }: ChangesData, storeNames: Map<string, string>): void {
  const chart = byId('changes-chart');
  const highest = Math.max(1, ...daily.map((day) => day.drops + day.rises));
  chart.replaceChildren(
    ...daily.map((day) => {
      const rise = el('div', 'bar-rise');
      const drop = el('div', 'bar-drop');
      // CSSOM writes are allowed under the page's style-src 'self'; style="" attributes are not.
      rise.style.height = `${(day.rises / highest) * 100}%`;
      drop.style.height = `${(day.drops / highest) * 100}%`;
      const bar = el('div', 'bar', rise, drop);
      bar.title = `${formatDay(day.day)}: ${formatInteger(day.drops)} bajadas, ${formatInteger(day.rises)} subidas`;
      return bar;
    }),
  );
  const total = daily.reduce((sum, day) => ({ drops: sum.drops + day.drops, rises: sum.rises + day.rises }), { drops: 0, rises: 0 });
  chart.setAttribute(
    'aria-label',
    `Bajadas y subidas de precio por día en los últimos ${daily.length} días: ${formatInteger(total.drops)} bajadas y ${formatInteger(total.rises)} subidas.`,
  );

  const middle = daily[Math.floor(daily.length / 2)];
  byId('changes-axis').replaceChildren(
    ...[daily[0], middle, daily[daily.length - 1]].filter(Boolean).map((day) => el('span', undefined, formatDay(day.day))),
  );

  const list = byId('movers');
  if (movers.length === 0) {
    list.replaceChildren(el('li', 'empty', 'Sin cambios de precio en este rango.'));
    return;
  }
  list.replaceChildren(
    ...movers.map((mover) => {
      const direction = mover.change < 0 ? 'drop' : 'rise';
      return el(
        'li',
        undefined,
        el(
          'div',
          'mover-text',
          el('span', 'mover-name', mover.skuName),
          el('span', 'muted', `${storeNames.get(mover.storeKey) ?? mover.storeKey} · ${formatMoney(mover.previousPrice)} → ${formatMoney(mover.price)}`),
        ),
        el('span', `mover-pct ${direction}`, formatChange(mover.change)),
      );
    }),
  );
}

function showError(error: unknown): void {
  const message =
    error instanceof ApiFailure && (error.status === 0 || error.status === 403)
      ? 'La sesión terminó. Recarga la página para volver a iniciar sesión.'
      : 'No se pudieron cargar los datos. Intenta de nuevo en unos minutos.';
  const box = byId('error');
  box.textContent = message;
  box.hidden = false;
}

function renderRanges(selected: number, onPick: (days: number) => void): void {
  byId('ranges').replaceChildren(
    ...CHANGE_RANGES.map((days) => {
      const button = el('button', undefined, `${days} días`) as HTMLButtonElement;
      button.type = 'button';
      button.setAttribute('aria-pressed', String(days === selected));
      button.addEventListener('click', () => onPick(days));
      return button;
    }),
  );
}

async function start(): Promise<void> {
  api.me().then(({ email }) => { byId('who').textContent = email; }, () => {});

  try {
    const [stores, runs, week, month] = await Promise.all([api.stores(), api.runs(), api.changes(7), api.changes(30)]);
    const storeNames = new Map(stores.data.map((store) => [store.key, store.name]));
    const weekTotals = week.data.daily.reduce((sum, day) => ({ drops: sum.drops + day.drops, rises: sum.rises + day.rises }), { drops: 0, rises: 0 });

    renderKpis(stores.data, weekTotals);
    renderStores(stores.data);
    renderRuns(runs.data, storeNames);
    renderChanges(month.data, storeNames);
    byId('updated').textContent = `Datos ${formatAgo(stores.generatedAt)}`;

    const pickRange = async (days: number) => {
      renderRanges(days, pickRange);
      try {
        renderChanges((await api.changes(days)).data, storeNames);
      } catch (error) {
        showError(error);
      }
    };
    renderRanges(30, pickRange);
  } catch (error) {
    showError(error);
  }
}

void start();
