import './styles.css';
import { api, ApiFailure, type AnalyticsAnswer, type SearchStats, type VisitStats, type ChangesData, type CollectSchedule, type GithubRun, type GithubRunsPage, type RunRow, type RunsPage, type StoreSummary } from './api';
import { STORES } from '../../src/stores.generated';
import { formatAgo, formatChange, formatDateTime, formatDay, formatDayRange, formatDuration, formatInteger, formatMoney, formatSeconds, formatUntil, formatWeekday } from './format';
import { attachTooltip } from './tooltip';

type RunStatus = RunRow['status'];

const STATUS_LABEL: Record<RunStatus, string> = { success: 'Éxito', partial: 'Parcial', failed: 'Falló', running: 'En curso' };
const STATUS_ICON: Record<RunStatus, string> = { success: '✓', partial: '!', failed: '×', running: '…' };
const CHANGE_RANGES = [7, 30, 90];
const GITHUB_LABEL: Record<GithubRun['state'], string> = {
  queued: 'En cola', in_progress: 'En curso', success: 'Éxito', failure: 'Falló', cancelled: 'Cancelado', other: 'Otro',
};
const GITHUB_ICON: Record<GithubRun['state'], string> = { queued: '…', in_progress: '…', success: '✓', failure: '×', cancelled: '–', other: '?' };
const TRIGGER_LABEL: Record<GithubRun['trigger'], string> = { dispatch: 'Cron del Worker', manual: 'A mano', other: 'Otro' };
// A relative change this large is more likely a wrong price at the store than a real offer.
const SUSPICIOUS_CHANGE = 2;
const STORE_NAMES = new Map<string, string>(STORES.map((store) => [store.key, store.name]));
const storeName = (key: string) => STORE_NAMES.get(key) ?? key;
const RUNS_PAGE_ROWS = 10;

// The store every filterable card shows; null for all of them. Kept in ?tienda= so a reload keeps it.
const STORE_PARAM = 'tienda';
function storeFromUrl(): string | null {
  const key = new URLSearchParams(window.location.search).get(STORE_PARAM);
  return key !== null && STORE_NAMES.has(key) ? key : null;
}
let selectedStore: string | null = storeFromUrl();
// Bumped on every store change: an answer for an earlier pick is dropped, never drawn.
let storeGeneration = 0;
let selectedDays = 30;
let storeSummaryRows: StoreSummary[] = [];
const GITHUB_PAGE_ROWS = 6;

// Builds DOM nodes with text only: nothing from the API is ever parsed as HTML.
function el(tag: string, className?: string, ...children: (Node | string)[]): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

const ARROW_PATHS = { drop: 'M6 2v8M2.5 6.5 6 10l3.5-3.5', rise: 'M6 10V2M2.5 5.5 6 2l3.5 3.5' } as const;

/** ▼ for a price drop, ▲ for a rise: the direction never depends on colour alone. */
function arrow(direction: 'drop' | 'rise'): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', `arrow arrow-${direction}`);
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ARROW_PATHS[direction]);
  svg.append(path);
  return svg;
}

function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`#${id} is missing from index.html`);
  return node;
}

function chip(kind: string, iconText: string, label: string): HTMLElement {
  const icon = el('span', undefined, iconText);
  icon.setAttribute('aria-hidden', 'true');
  return el('span', `chip chip-${kind}`, icon, label);
}

/** A link to a store page, opened in a new tab; only https links are shown as links. */
function storeLink(url: string, text: string): HTMLElement {
  if (!url.startsWith('https://')) return el('span', 'mover-name', text);
  const link = el('a', 'mover-name', text) as HTMLAnchorElement;
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = `${text} (abre la tienda en otra pestaña)`;
  return link;
}

function statusChip(status: RunStatus): HTMLElement {
  return chip(status, STATUS_ICON[status], STATUS_LABEL[status]);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A stroke chevron pointing left or right, decorative (the button carries the label). */
function chevron(direction: 'left' | 'right'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', direction === 'left' ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

/** "‹ 2 de 7 ›"; nothing when everything fits in one page. */
function renderPager(container: HTMLElement, page: number, pageSize: number, total: number, onPage: (page: number) => void): void {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1) {
    container.replaceChildren();
    return;
  }
  const button = (label: string, direction: 'left' | 'right', target: number, disabled: boolean) => {
    const node = el('button', 'icon-button', chevron(direction)) as HTMLButtonElement;
    node.type = 'button';
    node.disabled = disabled;
    node.setAttribute('aria-label', label);
    node.title = label;
    node.addEventListener('click', () => onPage(target));
    return node;
  };
  container.replaceChildren(
    button('Página anterior', 'left', page - 1, page <= 1),
    el('span', undefined, `${formatInteger(page)} de ${formatInteger(pages)}`),
    button('Página siguiente', 'right', page + 1, page >= pages),
  );
}

/** Grey placeholder rows while a table loads. */
function skeletonRows(tbody: HTMLElement, rows: number, columns: number): void {
  tbody.replaceChildren(
    ...Array.from({ length: rows }, () => el('tr', 'skeleton-row', ...Array.from({ length: columns }, () => el('td', undefined, el('span', 'skeleton'))))),
  );
}

function skeletonBlocks(container: HTMLElement, count: number, tag: string, className: string): void {
  container.replaceChildren(...Array.from({ length: count }, () => el(tag, className, el('span', 'skeleton skeleton-block'))));
}

function cell(content: Node | string, className?: string): HTMLElement {
  return el('td', className, content);
}

function renderKpis(allStores: StoreSummary[], changesWeek: { drops: number; rises: number }): void {
  const stores = selectedStore === null ? allStores : allStores.filter((store) => store.key === selectedStore);
  const sum = (pick: (store: StoreSummary) => number) => stores.reduce((total, store) => total + pick(store), 0);
  const kpis: [string, string, Node | string][] = [
    ['Productos activos', formatInteger(sum((s) => s.productsActive)), selectedStore === null ? `${stores.length} tiendas` : storeName(selectedStore)],
    ['SKUs activos', formatInteger(sum((s) => s.skusActive)), 'variantes con precio'],
    ['Productos nuevos', formatInteger(sum((s) => s.productsNew7d)), 'en 7 días'],
    [
      'Cambios de precio · 7 días',
      formatInteger(changesWeek.drops + changesWeek.rises),
      el(
        'span',
        'kpi-changes',
        // Each half stays whole: on a narrow card the line breaks only after the dot.
        el('span', 'nowrap', arrow('drop'), `${formatInteger(changesWeek.drops)} bajas`),
        ' · ',
        el('span', 'nowrap', arrow('rise'), `${formatInteger(changesWeek.rises)} alzas`),
      ),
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
        store.key === selectedStore ? 'selected' : undefined,
        cell(el('strong', undefined, store.name)),
        cell(formatInteger(store.productsActive), 'right'),
        cell(formatInteger(store.skusActive), 'right'),
        cell(formatInteger(store.productsNew7d), 'right'),
        cell(el('span', 'delta drop', arrow('drop'), formatInteger(store.priceDrops7d)), 'right'),
        cell(el('span', 'delta rise', arrow('rise'), formatInteger(store.priceRises7d)), 'right'),
        cell(formatInteger(store.skusStale), store.skusStale > 0 ? 'right stale' : 'right'),
        cell(store.lastRun ? el('span', undefined, statusChip(store.lastRun.status), ' ', formatDateTime(store.lastRun.startedAt)) : '—'),
      ),
    ),
  );
}

function renderRuns({ summary, runs, page, pageSize, total }: RunsPage): void {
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
        cell(storeName(run.storeKey)),
        cell(statusChip(run.status)),
        cell(formatDuration(run.startedAt, run.finishedAt) ?? '—', 'right'),
        cell(`${formatInteger(run.categoriesOk)}/${formatInteger(run.categoriesOk + run.categoriesFail)}`, 'right'),
        cell(formatInteger(run.productsSeen), 'right'),
        cell(formatInteger(run.eventsWritten), 'right'),
        cell(formatInteger(run.errorCount), run.errorCount > 0 ? 'right stale' : 'right'),
      ),
    ),
  );
  renderPager(byId('runs-pager'), page, pageSize, total, (target) => {
    skeletonRows(byId('runs'), RUNS_PAGE_ROWS, 8);
    const generation = storeGeneration;
    api.runs(target, selectedStore).then(({ data }) => {
      if (generation === storeGeneration) renderRuns(data);
    }, showError);
  });
}

function renderGithub(data: GithubRunsPage): void {
  const note = byId('github-note');
  note.hidden = data.configured;
  note.textContent = data.configured ? '' : 'Falta el secret GITHUB_TOKEN del Worker admin (docs/admin.md).';
  byId('github-runs').replaceChildren(
    ...data.runs.map((run) => {
      // With a store picked, the row describes that store's job in the run instead of the whole run.
      const job = selectedStore === null ? undefined : run.storeJob;
      const link = el('a', undefined, `#${run.number}`) as HTMLAnchorElement;
      link.href = job ? job.url : run.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';

      let status: Node | string;
      let duration: string | null;
      if (job === undefined) {
        const finished = run.state !== 'queued' && run.state !== 'in_progress';
        status = chip(run.state, GITHUB_ICON[run.state], GITHUB_LABEL[run.state]);
        duration = finished ? formatDuration(run.createdAt, run.updatedAt) : null;
      } else if (job === null) {
        status = el('span', 'muted', 'No incluida');
        duration = null;
      } else {
        status = chip(job.state, GITHUB_ICON[job.state], GITHUB_LABEL[job.state]);
        duration = job.startedAt && job.completedAt ? formatDuration(job.startedAt, job.completedAt) : null;
      }
      return el(
        'tr',
        undefined,
        cell(link),
        cell(formatDateTime(run.createdAt)),
        cell(TRIGGER_LABEL[run.trigger]),
        cell(status),
        cell(duration ?? '—', 'right'),
      );
    }),
  );
  renderPager(byId('github-pager'), data.page, data.pageSize, data.total, (target) => {
    skeletonRows(byId('github-runs'), GITHUB_PAGE_ROWS, 5);
    const generation = storeGeneration;
    api.githubRuns(target, selectedStore).then(({ data: next }) => {
      if (generation === storeGeneration) renderGithub(next);
    }, showError);
  });
}

let countdown: number | undefined;

function renderSchedule(schedule: CollectSchedule): void {
  const nextAt = Date.parse(schedule.next.at);
  const slotMs = (schedule.next.kind === 'regular' ? 6 : 2) * 3600_000;

  const kind = schedule.next.kind === 'regular' ? 'cada 6 h' : 'cada 2 h por evento';
  byId('next-at').textContent = `${formatDateTime(schedule.next.at)} · hora de Nicaragua`;

  // The day's slots in Managua time; the next run is one of them.
  const timeOnly = new Intl.DateTimeFormat('es-NI', { timeZone: 'America/Managua', hour: '2-digit', minute: '2-digit', hour12: false });
  const slotTimes = Array.from({ length: (24 * 3600_000) / slotMs }, (_, i) => timeOnly.format(new Date(nextAt + i * slotMs))).sort();
  const nextIndex = slotTimes.indexOf(timeOnly.format(new Date(nextAt)));

  // One segment per slot of the day: full once its time has passed, empty until then.
  const segments = slotTimes.map((time, index) => {
    const segment = el('div', index < nextIndex ? 'next-slot past' : 'next-slot');
    segment.title = index === nextIndex ? `${time} (próxima)` : time;
    return segment;
  });
  byId('next-slots').replaceChildren(...segments);
  byId('next-progress-label').textContent = `${nextIndex} de ${slotTimes.length} ejecuciones del día · ${kind}`;

  const paint = () => {
    if (Date.now() >= nextAt) {
      // The run has started: ask for the next one once GitHub has had time to pick it up.
      window.clearInterval(countdown);
      byId('next-in').textContent = 'en curso';
      window.setTimeout(() => api.schedule().then(({ data }) => renderSchedule(data), showError), 60_000);
      return;
    }
    byId('next-in').textContent = formatUntil(schedule.next.at);
  };
  byId('next-progress').hidden = false;
  window.clearInterval(countdown);
  countdown = window.setInterval(paint, 1000);
  paint();

  const facts: [string, string][] = [
    ['Horarios', slotTimes.join(' · ')],
    ['Tiendas', schedule.next.stores.length === STORES.length ? `las ${STORES.length} tiendas` : schedule.next.stores.map(storeName).join(', ') || '—'],
    ['Evento activo', schedule.activeEvent ? `${schedule.activeEvent.name} (${formatDayRange(schedule.activeEvent.start, schedule.activeEvent.end)})` : 'Ninguno'],
    [
      'Siguiente evento',
      schedule.upcomingEvent
        ? `${schedule.upcomingEvent.name}: cada 2 h desde ${formatDay(schedule.upcomingEvent.windowStart)}`
        : 'Ninguno',
    ],
  ];
  byId('next-facts').replaceChildren(
    ...facts.flatMap(([term, value]) => [el('dt', undefined, term), el('dd', term === 'Horarios' ? 'nowrap' : undefined, value)]),
  );
}

function renderChanges({ daily, movers }: ChangesData): void {
  const chart = byId('changes-chart');
  const highest = Math.max(1, ...daily.map((day) => day.drops + day.rises));
  chart.replaceChildren(
    ...daily.map((day) => {
      const rise = el('div', 'bar-rise');
      const drop = el('div', 'bar-drop');
      // CSSOM writes are allowed under the page's style-src 'self'; style="" attributes are not.
      rise.style.height = `${(day.rises / highest) * 100}%`;
      drop.style.height = `${(day.drops / highest) * 100}%`;
      return el('div', 'bar', rise, drop);
    }),
  );
  attachTooltip(
    chart,
    daily.map((day) => ({
      title: formatWeekday(day.day),
      rows: [
        { label: 'Bajas', value: formatInteger(day.drops), icon: arrow('drop') },
        { label: 'Alzas', value: formatInteger(day.rises), icon: arrow('rise') },
      ],
      total: { label: 'Cambios', value: formatInteger(day.drops + day.rises) },
    })),
  );
  const total = daily.reduce((sum, day) => ({ drops: sum.drops + day.drops, rises: sum.rises + day.rises }), { drops: 0, rises: 0 });
  chart.setAttribute(
    'aria-label',
    `Alzas y bajas de precio por día en los últimos ${daily.length} días: ${formatInteger(total.rises)} alzas y ${formatInteger(total.drops)} bajas.`,
  );

  const middle = daily[Math.floor(daily.length / 2)];
  byId('changes-axis').replaceChildren(
    ...[daily[0], middle, daily[daily.length - 1]].filter(Boolean).map((day) => el('span', undefined, formatDay(day.day))),
  );

  const list = byId('movers');
  setCardTitle('h-movers', `Mayores variaciones (${formatInteger(movers.length)})`);
  if (movers.length === 0) {
    list.replaceChildren(el('li', 'empty', 'Sin cambios de precio en este rango.'));
    return;
  }
  list.replaceChildren(
    ...movers.map((mover) => {
      const direction = mover.change < 0 ? 'drop' : 'rise';
      // Grid: name and change on the first line, store under the name, prices across the whole row.
      const item = el(
        'li',
        'mover',
        storeLink(mover.url, mover.skuName),
        el(
          'span',
          `mover-pct ${direction}${Math.abs(mover.change) >= SUSPICIOUS_CHANGE ? ' suspicious' : ''}`,
          arrow(direction),
          formatChange(mover.change),
          ...(Math.abs(mover.change) >= SUSPICIOUS_CHANGE ? [el('span', 'visually-hidden', ', posible error de precio')] : []),
        ),
        el('span', 'mover-detail', storeName(mover.storeKey)),
        el('span', 'mover-prices', `${formatMoney(mover.previousPrice)} → ${formatMoney(mover.price)}`),
      );
      if (Math.abs(mover.change) >= SUSPICIOUS_CHANGE) item.title = 'Cambio de 200 % o más: posible error de precio en la tienda';
      return item;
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

const SOURCE_ORDER = ['other', 'extension', 'landing'];
const OUTCOME_LABEL: Record<string, string> = { found: 'Con historial', not_tracked: 'Sin historial', error: 'Error' };

/** The last `days` calendar days in Managua, oldest first, as YYYY-MM-DD. */
function recentDays(days: number): string[] {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Managua' }).format(new Date());
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (days - 1 - i));
    return date.toISOString().slice(0, 10);
  });
}

function renderAxis(container: HTMLElement, days: string[]): void {
  const picks = [days[0], days[Math.floor(days.length / 2)], days[days.length - 1]].filter(Boolean);
  container.replaceChildren(...picks.map((day) => el('span', undefined, formatDay(day))));
}

/** Shows why an analytics card has no data, and clears its skeletons. Returns the stats when there are some. */
function analyticsStats<T>(answer: AnalyticsAnswer<T>, noteId: string, clear: string[]): T | null {
  const note = byId(noteId);
  if ('stats' in answer) {
    note.hidden = true;
    return answer.stats;
  }
  note.hidden = false;
  note.textContent = answer.configured
    ? `No se pudo consultar Cloudflare: ${answer.error}`
    : 'Faltan los secrets CF_ACCOUNT_ID, CF_API_TOKEN o WEB_ANALYTICS_SITE_TAG del Worker admin (docs/admin.md).';
  for (const id of clear) byId(id).replaceChildren();
  return null;
}

function renderSearches(answer: AnalyticsAnswer<SearchStats>): void {
  byId('searches-chart').classList.remove('loading');
  const stats = analyticsStats(answer, 'searches-note', ['searches-chart', 'top-searched', 'searches-stats']);
  if (stats === null) return;

  const days = recentDays(stats.days);
  const perDay = new Map<string, Record<string, number>>();
  for (const row of stats.daily) {
    const counts = perDay.get(row.day) ?? {};
    const source = SOURCE_ORDER.includes(row.source) ? row.source : 'other';
    counts[source] = (counts[source] ?? 0) + row.searches;
    perDay.set(row.day, counts);
  }
  const totalOf = (counts: Record<string, number> | undefined) => SOURCE_ORDER.reduce((sum, source) => sum + (counts?.[source] ?? 0), 0);
  const highest = Math.max(1, ...days.map((day) => totalOf(perDay.get(day))));
  const chart = byId('searches-chart');
  chart.replaceChildren(
    ...days.map((day) => {
      const counts = perDay.get(day) ?? {};
      const segments = SOURCE_ORDER.map((source) => {
        const segment = el('div', `bar-${source}`);
        segment.style.height = `${((counts[source] ?? 0) / highest) * 100}%`;
        return segment;
      });
      return el('div', 'bar', ...segments);
    }),
  );
  attachTooltip(
    chart,
    days.map((day) => {
      const counts = perDay.get(day) ?? {};
      return {
        title: formatWeekday(day),
        rows: [
          { label: 'Landing', value: formatInteger(counts.landing ?? 0), swatch: 'bar-landing' },
          { label: 'Extensión', value: formatInteger(counts.extension ?? 0), swatch: 'bar-extension' },
          { label: 'Otro', value: formatInteger(counts.other ?? 0), swatch: 'bar-other' },
        ],
        total: { label: 'Búsquedas', value: formatInteger(totalOf(counts)) },
      };
    }),
  );
  const total = Object.values(stats.outcomes).reduce((sum, value) => sum + value, 0);
  chart.setAttribute('aria-label', `Búsquedas por día en los últimos ${stats.days} días: ${formatInteger(total)} en total.`);
  renderAxis(byId('searches-axis'), days);

  const share = (outcome: string) => (total > 0 ? `${Math.round(((stats.outcomes[outcome] ?? 0) / total) * 100)} %` : '—');
  byId('searches-stats').replaceChildren(
    el('span', undefined, 'Total: ', el('strong', undefined, formatInteger(total))),
    ...['found', 'not_tracked', 'error'].map((outcome) => el('span', undefined, `${OUTCOME_LABEL[outcome]}: `, el('strong', undefined, share(outcome)))),
  );

  const list = byId('top-searched');
  if (stats.top.length === 0) {
    list.replaceChildren(el('li', 'empty', 'Todavía no hay búsquedas.'));
    return;
  }
  const most = stats.top[0].searches;
  list.replaceChildren(
    ...stats.top.map((item, index) => {
      const fill = el('div', 'rank-fill');
      fill.style.width = `${(item.searches / most) * 100}%`;
      return el(
        'li',
        undefined,
        el('span', 'rank', String(index + 1)),
        el(
          'div',
          'rank-body',
          el('div', 'rank-line', el('span', 'rank-name', item.name ?? item.product), el('span', 'rank-count', formatInteger(item.searches))),
          el('span', 'rank-store', storeName(item.storeKey)),
          el('div', 'rank-track', fill),
        ),
      );
    }),
  );
}

// Web Analytics reports these timings in microseconds.
function formatTiming(microseconds: number | null): string {
  if (microseconds === null) return '—';
  const ms = microseconds / 1000;
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

function renderVisits(answer: AnalyticsAnswer<VisitStats>): void {
  byId('visits-chart').classList.remove('loading');
  const stats = analyticsStats(answer, 'visits-note', ['visits-chart', 'visits-kpis', 'countries', 'referers']);
  if (stats === null) return;

  const days = recentDays(stats.days);
  const perDay = new Map(stats.daily.map((row) => [row.day, row]));
  const pageViews = stats.daily.reduce((sum, row) => sum + row.pageViews, 0);
  const visits = stats.daily.reduce((sum, row) => sum + row.visits, 0);
  const kpis: [string, string][] = [
    ['Páginas vistas', formatInteger(pageViews)],
    ['Visitas', formatInteger(visits)],
    ['LCP p75', formatTiming(stats.vitals.lcp)],
    ['INP p75', formatTiming(stats.vitals.inp)],
  ];
  byId('visits-kpis').replaceChildren(
    ...kpis.map(([label, value]) => el('div', 'mini-kpi', el('span', 'kpi-label', label), el('span', 'mini-kpi-value', value))),
  );

  const highest = Math.max(1, ...days.map((day) => perDay.get(day)?.pageViews ?? 0));
  const chart = byId('visits-chart');
  chart.replaceChildren(
    ...days.map((day) => {
      const value = perDay.get(day)?.pageViews ?? 0;
      const fill = el('div', 'bar-visits');
      fill.style.height = `${(value / highest) * 100}%`;
      return el('div', 'bar', fill);
    }),
  );
  attachTooltip(
    chart,
    days.map((day) => ({
      title: formatWeekday(day),
      rows: [
        { label: 'Páginas vistas', value: formatInteger(perDay.get(day)?.pageViews ?? 0), swatch: 'bar-visits' },
        { label: 'Visitas', value: formatInteger(perDay.get(day)?.visits ?? 0) },
      ],
    })),
  );
  chart.setAttribute('aria-label', `Páginas vistas por día en los últimos ${stats.days} días: ${formatInteger(pageViews)} en total.`);
  renderAxis(byId('visits-axis'), days);

  const shareList = (id: string, rows: { label: string; pageViews: number }[]) => {
    byId(id).replaceChildren(
      ...(rows.length === 0
        ? [el('li', 'empty', 'Sin datos.')]
        : rows.map((row) =>
            el('li', undefined, el('span', 'share-name', row.label), el('span', 'num', pageViews > 0 ? `${Math.round((row.pageViews / pageViews) * 100)} %` : '—')),
          )),
    );
  };
  // Web Analytics names countries by ISO code.
  const countryNames = new Intl.DisplayNames(['es'], { type: 'region' });
  const countryLabel = (code: string) => {
    if (!/^[A-Z]{2}$/.test(code)) return code || 'Desconocido';
    return countryNames.of(code) ?? code;
  };
  shareList('countries', stats.countries.map((row) => ({ label: countryLabel(row.name), pageViews: row.pageViews })));
  shareList('referers', stats.referers.map((row) => ({ label: row.host || 'Directo', pageViews: row.pageViews })));
}

function showSkeletons(): void {
  skeletonBlocks(byId('kpis'), 5, 'div', 'kpi');
  skeletonRows(byId('github-runs'), GITHUB_PAGE_ROWS, 5);
  skeletonRows(byId('runs'), RUNS_PAGE_ROWS, 8);
  skeletonRows(byId('stores'), STORES.length, 8);
  skeletonBlocks(byId('movers'), 6, 'li', 'mover-skeleton');
  byId('changes-chart').classList.add('loading');
  byId('next-in').replaceChildren(el('span', 'skeleton skeleton-on-dark skeleton-title'));
  byId('searches-chart').classList.add('loading');
  byId('visits-chart').classList.add('loading');
  skeletonBlocks(byId('top-searched'), 6, 'li', 'mover-skeleton');
  skeletonBlocks(byId('visits-kpis'), 4, 'div', 'mini-kpi');
  skeletonBlocks(byId('countries'), 4, 'li', 'mover-skeleton');
  skeletonBlocks(byId('referers'), 4, 'li', 'mover-skeleton');
}

function sumWeek(days: { drops: number; rises: number }[]) {
  return days.reduce((sum, day) => ({ drops: sum.drops + day.drops, rises: sum.rises + day.rises }), { drops: 0, rises: 0 });
}

async function start(): Promise<void> {
  showSkeletons();
  api.me().then(({ email }) => { byId('who').textContent = email; }, () => {});

  // Each card shows up as soon as its own data arrives; one failure does not hide the others.
  api.schedule().then(({ data }) => renderSchedule(data), showError);
  api.visits().then(({ data }) => renderVisits(data), showError);

  const pickRange = async (days: number) => {
    selectedDays = days;
    renderRanges(days, pickRange);
    byId('changes-chart').classList.add('loading');
    const generation = storeGeneration;
    try {
      const { data } = await api.changes(days, selectedStore);
      if (generation === storeGeneration) renderChanges(data);
    } catch (error) {
      showError(error);
    } finally {
      if (generation === storeGeneration) byId('changes-chart').classList.remove('loading');
    }
  };
  renderRanges(selectedDays, pickRange);

  renderStoreFilter();
  loadStoreCards();
}

// Titles of the cards the store filter narrows.
const FILTERED_TITLES: Record<string, string> = {
  'h-github': 'Ejecuciones en GitHub',
  'h-runs': 'Últimos collects',
  'h-changes': 'Cambios de precio por día',
  'h-movers': 'Mayores variaciones',
  'h-searches': 'Búsquedas por día · 30 días',
  'h-top': 'Más buscados · 30 días',
};

/** A filtered card's title, followed by the store it shows when one is picked. */
function setCardTitle(id: string, title: string): void {
  const heading = byId(id);
  if (selectedStore === null) heading.replaceChildren(title);
  else heading.replaceChildren(title, el('span', 'title-sep', ' · '), el('span', 'title-store', storeName(selectedStore)));
}

/** Loads every card that can be narrowed to one store, for the store picked now. */
function loadStoreCards(): void {
  const generation = ++storeGeneration;
  const current = () => generation === storeGeneration;
  for (const [id, title] of Object.entries(FILTERED_TITLES)) setCardTitle(id, title);
  for (const note of document.querySelectorAll<HTMLElement>('.scope-note')) note.hidden = selectedStore === null;

  skeletonRows(byId('github-runs'), GITHUB_PAGE_ROWS, 5);
  api.githubRuns(1, selectedStore).then(({ data }) => current() && renderGithub(data), () => {
    if (!current()) return;
    const note = byId('github-note');
    note.hidden = false;
    note.textContent = 'No se pudo consultar GitHub.';
    byId('github-runs').replaceChildren();
  });

  skeletonRows(byId('runs'), RUNS_PAGE_ROWS, 8);
  api.runs(1, selectedStore).then(({ data }) => current() && renderRuns(data), showError);

  byId('searches-chart').classList.add('loading');
  skeletonBlocks(byId('top-searched'), 6, 'li', 'mover-skeleton');
  api.searches(selectedStore).then(({ data }) => current() && renderSearches(data), showError);

  byId('changes-chart').classList.add('loading');
  skeletonBlocks(byId('movers'), 6, 'li', 'mover-skeleton');
  api.changes(selectedDays, selectedStore).then(({ data }) => {
    if (!current()) return;
    renderChanges(data);
    byId('changes-chart').classList.remove('loading');
  }, showError);

  skeletonBlocks(byId('kpis'), 5, 'div', 'kpi');
  // The 7-day change counts come from the changes of the picked store; the rest from /api/stores.
  Promise.all([api.stores(), api.changes(7, selectedStore)]).then(([stores, week]) => {
    if (!current()) return;
    storeSummaryRows = stores.data;
    renderKpis(stores.data, sumWeek(week.data.daily));
    renderStores(stores.data);
    byId('updated').textContent = `Datos ${formatAgo(stores.generatedAt)}`;
  }, showError);
}

function renderStoreFilter(): void {
  const select = byId('store-filter') as HTMLSelectElement;
  // Same order as the stores table.
  const byKey = [...STORES].sort((a, b) => a.key.localeCompare(b.key));
  const options: [string, string][] = [['', 'Todas las tiendas'], ...byKey.map((store): [string, string] => [store.key, store.name])];
  select.replaceChildren(
    ...options.map(([key, label]) => {
      const option = el('option', undefined, label) as HTMLOptionElement;
      option.value = key;
      return option;
    }),
  );
  select.value = selectedStore ?? '';
  select.onchange = () => {
    const key = select.value === '' ? null : select.value;
    if (key === selectedStore) return;
    selectedStore = key;
    const url = new URL(window.location.href);
    if (key === null) url.searchParams.delete(STORE_PARAM);
    else url.searchParams.set(STORE_PARAM, key);
    window.history.replaceState(null, '', url);
    if (storeSummaryRows.length > 0) renderStores(storeSummaryRows);
    loadStoreCards();
  };
}

void start();
