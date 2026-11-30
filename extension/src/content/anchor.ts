import type { StoreAdapter } from './adapters/types';

export const ROOT_ID = 'ptni-root';
export const FLOATING_ID = 'ptni-floating';
export const ANCHOR_TIMEOUT_MS = 5000;

const FLOATING_CSS = `
.panel { background: #fff; border: 1px solid #d0d7de; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.18); }
.toggle {
  all: unset; box-sizing: border-box; display: flex; justify-content: space-between; width: 100%; cursor: pointer;
  padding: 8px 12px; font: 600 14px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2328;
}
.toggle:focus-visible { outline: 2px solid #0969da; outline-offset: -2px; }
.body { max-height: min(70vh, 640px); overflow: auto; padding: 0 8px; }
.body[hidden] { display: none; }
`;

/**
 * Keeps the widget host (#ptni-root) placed: right after the gallery when the adapter finds it, or inside a
 * collapsible floating panel when the gallery has not appeared after ANCHOR_TIMEOUT_MS.
 */
export class Placement {
  readonly root: HTMLElement;
  private floating: HTMLElement | null = null;
  private readonly startedAt: number;

  constructor(
    private readonly doc: Document,
    private readonly adapter: StoreAdapter,
    private readonly now: () => number = Date.now,
  ) {
    this.root = doc.createElement('div');
    this.root.id = ROOT_ID;
    this.startedAt = now();
  }

  get mode(): 'anchored' | 'floating' | 'pending' {
    if (this.floating?.isConnected && this.floating.contains(this.root)) return 'floating';
    if (this.root.isConnected) return 'anchored';
    return 'pending';
  }

  /** Idempotent; called on start and whenever the page mutates. */
  ensure(): void {
    const anchor = this.adapter.findAnchor(this.doc);
    if (anchor) {
      // Only move when needed: re-inserting on every mutation would fight the store's own rendering.
      if (this.mode !== 'anchored' || this.root.parentElement !== anchor.parentElement) {
        anchor.after(this.root);
        this.removeFloating();
      }
      return;
    }
    if (this.mode === 'pending' && this.now() - this.startedAt >= ANCHOR_TIMEOUT_MS) {
      this.showFloating();
    }
  }

  remove(): void {
    this.root.remove();
    this.removeFloating();
  }

  private showFloating(): void {
    const floating = this.floating ?? this.createFloating();
    floating.append(this.root);
    if (!floating.isConnected) this.doc.body.append(floating);
  }

  private createFloating(): HTMLElement {
    const floating = this.doc.createElement('div');
    floating.id = FLOATING_ID;
    // Inline so page rules (which beat :host) cannot move the panel.
    floating.style.cssText =
      'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483000;width:min(440px,calc(100vw - 32px));display:block';
    const shadow = floating.attachShadow({ mode: 'open' });
    const style = this.doc.createElement('style');
    style.textContent = FLOATING_CSS;
    const panel = this.doc.createElement('div');
    panel.className = 'panel';
    const toggle = this.doc.createElement('button');
    toggle.type = 'button';
    toggle.className = 'toggle';
    toggle.setAttribute('aria-expanded', 'true');
    toggle.innerHTML = '<span>Historial de precio</span><span aria-hidden="true">▾</span>';
    const body = this.doc.createElement('div');
    body.className = 'body';
    body.append(this.doc.createElement('slot'));
    toggle.addEventListener('click', () => {
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      toggle.lastElementChild!.textContent = expanded ? '▸' : '▾';
      body.hidden = expanded;
    });
    panel.append(toggle, body);
    shadow.append(style, panel);
    this.floating = floating;
    return floating;
  }

  private removeFloating(): void {
    this.floating?.remove();
  }
}
