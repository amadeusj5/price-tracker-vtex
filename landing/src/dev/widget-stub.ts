// Stand-in for packages/widget in dev, mock and tests when the real widget is missing. Never used in a
// production build (vite.config.ts refuses to build without the real widget). Only honours the
// contract surface the landing relies on: states, data and the variant selector.
import type { MountWidget, WidgetOptions } from '../../../packages/widget/src/types';

const STATE_TEXT: Record<Exclude<WidgetOptions['state'], 'ready'>, string> = {
  loading: 'Cargando historial…',
  not_tracked_yet: 'Todavía no tenemos historial de este producto',
  error: 'No pudimos cargar el historial',
};

export const mountWidget: MountWidget = (initial) => {
  let opts: WidgetOptions = { ...initial };
  const root = opts.host.shadowRoot ?? opts.host.attachShadow({ mode: 'open' });

  function render(): void {
    root.replaceChildren();
    const box = document.createElement('div');
    box.setAttribute('data-stub-widget', opts.state);
    box.style.cssText = 'border:1px dashed currentColor;border-radius:8px;padding:12px;font:inherit';

    const title = document.createElement('strong');
    title.textContent = 'Historial de precio (widget de prueba)';
    box.append(title);

    const body = document.createElement('p');
    if (opts.state !== 'ready' || opts.data === null) {
      body.textContent = opts.state === 'ready' ? STATE_TEXT.loading : STATE_TEXT[opts.state];
      box.append(body);
      root.append(box);
      return;
    }

    const data = opts.data;
    const money = new Intl.NumberFormat(data.store.locale, { style: 'currency', currency: data.store.currency });
    body.textContent = `${data.sku.name} · SKU ${data.sku.sku_id} · ${money.format(data.current.price)}`;
    box.append(body);

    if (data.variants.length > 1) {
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Variante');
      for (const variant of data.variants) {
        const option = document.createElement('option');
        option.value = variant.sku_id;
        option.textContent = variant.name;
        option.selected = variant.sku_id === data.sku.sku_id;
        select.append(option);
      }
      select.addEventListener('change', () => opts.onVariantChange?.(select.value));
      box.append(select);
    }
    root.append(box);
  }

  render();
  return {
    update(partial) {
      opts = { ...opts, ...partial };
      render();
    },
    destroy() {
      root.replaceChildren();
    },
  };
};
