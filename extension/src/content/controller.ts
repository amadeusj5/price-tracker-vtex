import { mountWidget, RETRY_EVENT, type WidgetHandle } from '@price-tracker-ni/widget';
import type { HistoryRequest, HistoryResult } from '../messages';
import { adapterForHost } from './adapters/index';
import type { Selection, StoreAdapter } from './adapters/types';
import { ANCHOR_TIMEOUT_MS, Placement } from './anchor';

export type RequestHistory = (request: HistoryRequest) => Promise<HistoryResult>;

interface ActivePage {
  href: string;
  adapter: StoreAdapter;
  selection: Selection;
  placement: Placement;
  widget: WidgetHandle;
}

/**
 * One widget per product page. Every URL change re-reads the selection; responses for a page the user has
 * already left are dropped, so the widget never shows the previous product.
 */
export class PageController {
  private active: ActivePage | null = null;
  private requestSeq = 0;
  private observer: MutationObserver | null = null;
  private placementCheckQueued = false;
  private floatingTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly doc: Document,
    private readonly requestHistory: RequestHistory,
  ) {}

  handleUrl(href: string): void {
    const url = new URL(href);
    const adapter = adapterForHost(url.host);
    if (!adapter || !adapter.isProductPage(url)) {
      this.teardown();
      return;
    }
    if (this.active?.href === href) return;

    const selection = adapter.readSelection(this.doc, url) ?? { slug: '', skuId: null };
    if (!this.active || this.active.adapter !== adapter) {
      this.teardown();
      this.active = this.mount(href, adapter, selection);
    } else {
      this.active.href = href;
      this.active.selection = selection;
    }
    void this.load();
  }

  teardown(): void {
    this.requestSeq++;
    clearTimeout(this.floatingTimer);
    this.observer?.disconnect();
    this.observer = null;
    if (!this.active) return;
    this.active.widget.destroy();
    this.active.placement.remove();
    this.active = null;
  }

  private mount(href: string, adapter: StoreAdapter, selection: Selection): ActivePage {
    const placement = new Placement(this.doc, adapter);
    placement.ensure();
    const widget = mountWidget({
      host: placement.root,
      data: null,
      state: 'loading',
      livePrice: selection.livePrice,
    });
    placement.root.addEventListener(RETRY_EVENT, () => void this.load());

    this.observer = new MutationObserver(() => this.queuePlacementCheck());
    this.observer.observe(this.doc.body, { childList: true, subtree: true });
    this.floatingTimer = setTimeout(() => this.queuePlacementCheck(), ANCHOR_TIMEOUT_MS + 50);

    return { href, adapter, selection, placement, widget };
  }

  // The store re-renders often; batch checks so a burst of mutations costs one lookup.
  private queuePlacementCheck(): void {
    if (this.placementCheckQueued) return;
    this.placementCheckQueued = true;
    setTimeout(() => {
      this.placementCheckQueued = false;
      this.active?.placement.ensure();
    }, 100);
  }

  private async load(): Promise<void> {
    const active = this.active;
    if (!active) return;
    const seq = ++this.requestSeq;
    const { selection, adapter, href, widget, placement } = active;
    // Exposed for debugging and the E2E checks: which product the widget is showing right now.
    placement.root.dataset.slug = selection.slug;
    placement.root.dataset.sku = selection.skuId ?? '';
    placement.root.dataset.state = 'loading';
    widget.update({ state: 'loading', data: null, livePrice: selection.livePrice });

    let result: HistoryResult;
    try {
      result = await this.requestHistory({ type: 'history', url: href, storeKey: adapter.storeKey, skuId: selection.skuId });
    } catch (error) {
      result = { status: 'error', error: String(error) };
    }
    if (seq !== this.requestSeq || this.active !== active) return;

    placement.root.dataset.state = result.status;
    if (result.status === 'ok') {
      widget.update({ state: 'ready', data: result.data, livePrice: selection.livePrice });
    } else if (result.status === 'not_tracked_yet') {
      widget.update({ state: 'not_tracked_yet', data: null, livePrice: selection.livePrice });
    } else {
      widget.update({ state: 'error', data: null, livePrice: selection.livePrice });
    }
  }
}
