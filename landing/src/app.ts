import type { HistoryResponse, MountWidget, WidgetHandle } from '../../packages/widget/src/types';
import { fetchHistory, type FetchFailure, type HistoryQuery } from './api';
import { thumbnailUrl } from './images';
import { MESSAGES, SHARE_COPIED, SHARE_FAILED } from './messages';
import { parseProductUrl, variantUrl, type ParseError } from './parse-url';
import { rotatePlaceholder } from './placeholder';

export interface AppDeps {
  doc: Document;
  win: Window;
  fetchImpl: typeof fetch;
  apiBaseUrl: string;
  mountWidget: MountWidget;
  /** Products the "o mira un ejemplo" button loads, one per click in turn; without any the button stays hidden. */
  exampleUrls?: readonly string[];
  /** Sample links the input's placeholder cycles through. */
  placeholders?: readonly string[];
}

interface Elements {
  form: HTMLFormElement;
  input: HTMLInputElement;
  message: HTMLElement;
  retryButton: HTMLButtonElement;
  result: HTMLElement;
  widgetHost: HTMLElement;
  product: HTMLElement;
  productImages: HTMLElement;
  productName: HTMLElement;
  productStore: HTMLElement;
  productLink: HTMLAnchorElement;
  shareButton: HTMLButtonElement;
  shareFeedback: HTMLElement;
}

function requireElement<T extends HTMLElement>(doc: Document, id: string): T {
  const element = doc.getElementById(id);
  if (element === null) throw new Error(`Missing #${id} in index.html`);
  return element as T;
}

function findElements(doc: Document): Elements {
  return {
    form: requireElement(doc, 'search-form'),
    input: requireElement(doc, 'url-input'),
    message: requireElement(doc, 'message'),
    retryButton: requireElement(doc, 'retry-button'),
    result: requireElement(doc, 'result'),
    widgetHost: requireElement(doc, 'widget-host'),
    product: requireElement(doc, 'product'),
    productImages: requireElement(doc, 'product-images'),
    productName: requireElement(doc, 'product-name'),
    productStore: requireElement(doc, 'product-store'),
    productLink: requireElement(doc, 'product-link'),
    shareButton: requireElement(doc, 'share-button'),
    shareFeedback: requireElement(doc, 'share-feedback'),
  };
}

export interface App {
  search(text: string): Promise<void>;
}

export function createApp(deps: AppDeps): App {
  const { doc, win, fetchImpl, apiBaseUrl, mountWidget } = deps;
  const el = findElements(doc);

  let widget: WidgetHandle | null = null;
  let current: HistoryResponse | null = null;
  let lastQuery: HistoryQuery | null = null;
  let inFlight: AbortController | null = null;

  function showMessage(key: ParseError | FetchFailure): void {
    el.message.textContent = MESSAGES[key];
    el.message.hidden = false;
    el.retryButton.hidden = key !== 'unavailable';
  }

  function clearMessage(): void {
    el.message.textContent = '';
    el.message.hidden = true;
    el.retryButton.hidden = true;
  }

  function setShareableUrl(productUrl: string): void {
    const pageUrl = new URL(win.location.href);
    pageUrl.search = '';
    pageUrl.hash = '';
    pageUrl.searchParams.set('url', productUrl);
    win.history.replaceState(null, '', pageUrl.toString());
  }

  // A host keeps its shadowRoot after destroy() and attachShadow() cannot run twice on it,
  // so every new mount gets a fresh host element.
  function replaceWidgetHost(): void {
    const freshHost = el.widgetHost.cloneNode(false) as HTMLElement;
    el.widgetHost.replaceWith(freshHost);
    el.widgetHost = freshHost;
  }

  function hideResult(): void {
    if (widget !== null) {
      widget.destroy();
      widget = null;
      replaceWidgetHost();
    }
    current = null;
    el.result.hidden = true;
    el.product.hidden = true;
  }

  // A new search scrolls the result into view: on a phone it starts below the cover.
  function revealResult(): void {
    if (typeof el.result.scrollIntoView !== 'function') return;
    const reduceMotion = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    el.result.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }

  function showLoading(keepData: boolean): void {
    el.result.hidden = false;
    el.shareFeedback.textContent = '';
    if (!keepData) {
      el.product.hidden = true;
      revealResult();
    }

    if (widget === null) {
      widget = mountWidget({ host: el.widgetHost, data: null, state: 'loading', onVariantChange: changeVariant });
    } else if (keepData) {
      widget.update({ state: 'loading' });
    } else {
      widget.update({ state: 'loading', data: null });
    }
  }

  // The store link comes from the API; only use it if it passes the same rules as user input.
  function resolvedProductUrl(data: HistoryResponse): string | null {
    const parsed = parseProductUrl(data.product.url);
    if (!parsed.ok) return null;
    if (data.variants.length === 0) return parsed.url;
    return variantUrl(parsed.url, data.sku.sku_id);
  }

  function showImages(data: HistoryResponse): void {
    const urls = data.sku.images.map(thumbnailUrl).filter((url): url is string => url !== null);
    el.productImages.replaceChildren(
      ...urls.map((src, index) => {
        const img = doc.createElement('img');
        img.src = src;
        img.alt = `${data.sku.name}, foto ${index + 1}`;
        img.width = 120;
        img.height = 120;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        return img;
      }),
    );
    el.productImages.hidden = urls.length === 0;
  }

  function showProduct(data: HistoryResponse): void {
    showImages(data);
    el.productName.textContent = data.product.name;
    el.productStore.textContent = data.store.name;

    const productUrl = resolvedProductUrl(data);
    if (productUrl === null) {
      el.productLink.hidden = true;
      el.productLink.removeAttribute('href');
    } else {
      el.productLink.hidden = false;
      el.productLink.href = productUrl;
      setShareableUrl(productUrl);
      el.input.value = productUrl;
    }
    el.product.hidden = false;
  }

  async function load(query: HistoryQuery, keepData: boolean): Promise<void> {
    inFlight?.abort();
    const controller = new AbortController();
    inFlight = controller;
    lastQuery = query;

    clearMessage();
    showLoading(keepData);

    let result;
    try {
      result = await fetchHistory(fetchImpl, apiBaseUrl, query, controller.signal);
    } catch {
      return;
    }
    if (controller !== inFlight) return;
    inFlight = null;

    if (result.ok) {
      current = result.data;
      widget?.update({ state: 'ready', data: result.data });
      showProduct(result.data);
      return;
    }

    hideResult();
    showMessage(result.failure);
  }

  async function search(text: string): Promise<void> {
    const parsed = parseProductUrl(text);
    if (!parsed.ok) {
      inFlight?.abort();
      inFlight = null;
      hideResult();
      showMessage(parsed.error);
      return;
    }
    el.input.value = parsed.url;
    setShareableUrl(parsed.url);
    await load({ url: parsed.url }, false);
  }

  function changeVariant(skuId: string): void {
    if (current === null || skuId === current.sku.sku_id) return;
    void load({ store: current.store.key, sku: skuId }, true);
  }

  async function share(): Promise<void> {
    const url = win.location.href;
    const title = current ? `Historial de precio: ${current.product.name}` : doc.title;
    const nav = win.navigator;

    if (typeof nav.share === 'function') {
      try {
        await nav.share({ title, url });
        return;
      } catch (error) {
        if ((error as DOMException)?.name === 'AbortError') return;
      }
    }

    try {
      await nav.clipboard.writeText(url);
      el.shareFeedback.textContent = SHARE_COPIED;
    } catch {
      el.shareFeedback.textContent = SHARE_FAILED;
    }
  }

  el.form.addEventListener('submit', (event) => {
    event.preventDefault();
    void search(el.input.value);
  });
  el.retryButton.addEventListener('click', () => {
    if (lastQuery !== null) void load(lastQuery, false);
  });
  el.shareButton.addEventListener('click', () => void share());


  const exampleButton = doc.getElementById('example-button');
  const exampleUrls = deps.exampleUrls ?? [];
  if (exampleButton !== null && exampleUrls.length > 0) {
    let nextExample = 0;
    exampleButton.hidden = false;
    exampleButton.addEventListener('click', () => {
      const exampleUrl = exampleUrls[nextExample];
      nextExample = (nextExample + 1) % exampleUrls.length;
      el.input.value = exampleUrl;
      void search(exampleUrl);
    });
  }

  if (deps.placeholders) rotatePlaceholder(el.input, deps.placeholders, win);

  const initialUrl = new URL(win.location.href).searchParams.get('url');
  if (initialUrl !== null) {
    el.input.value = initialUrl;
    void search(initialUrl);
  }

  return { search };
}
