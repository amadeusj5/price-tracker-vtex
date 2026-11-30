import { mountWidget, RETRY_EVENT, type HistoryResponse, type WidgetOptions, type WidgetState } from '../src/index';
import { HISTORY_FIXTURES, type FixtureName } from '../fixtures/index';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fixtureSelect = $<HTMLSelectElement>('fixture');
const stateSelect = $<HTMLSelectElement>('state');
const liveToggle = $<HTMLInputElement>('live');
const variantsToggle = $<HTMLInputElement>('variants');
const hostileToggle = $<HTMLInputElement>('hostile');
const widthSelect = $<HTMLSelectElement>('width');
const host = $<HTMLDivElement>('host');
const log = $<HTMLPreElement>('log');

for (const name of Object.keys(HISTORY_FIXTURES)) fixtureSelect.add(new Option(name, name));

const allFixtures = Object.values(HISTORY_FIXTURES) as HistoryResponse[];

function currentData(): HistoryResponse {
  return HISTORY_FIXTURES[fixtureSelect.value as FixtureName] as HistoryResponse;
}

function options(): Partial<WidgetOptions> {
  const data = currentData();
  return {
    data,
    state: stateSelect.value as WidgetState,
    livePrice: liveToggle.checked
      ? { price: Math.round(data.current.price * 95) / 100, listPrice: data.current.list_price }
      : undefined,
    onVariantChange: variantsToggle.checked ? onVariantChange : undefined,
  };
}

function onVariantChange(skuId: string): void {
  log.textContent = `onVariantChange(${skuId})`;
  const match = allFixtures.find((fixture) => fixture.sku.sku_id === skuId);
  const name = Object.entries(HISTORY_FIXTURES).find(([, fixture]) => fixture === match)?.[0];
  if (name) {
    fixtureSelect.value = name;
    widget.update(options());
  }
}

const widget = mountWidget({ host, ...(options() as Omit<WidgetOptions, 'host'>) });
host.addEventListener(RETRY_EVENT, () => {
  log.textContent = 'retry';
  stateSelect.value = 'loading';
  widget.update(options());
  setTimeout(() => {
    stateSelect.value = 'ready';
    widget.update(options());
  }, 800);
});

for (const control of [fixtureSelect, stateSelect, liveToggle, variantsToggle]) {
  control.addEventListener('change', () => widget.update(options()));
}
hostileToggle.addEventListener('change', () => document.body.classList.toggle('hostile', hostileToggle.checked));
widthSelect.addEventListener('change', () => {
  $('frame').style.width = `${widthSelect.value}px`;
});
