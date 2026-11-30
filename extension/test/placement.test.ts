import { beforeEach, describe, expect, it } from 'vitest';
import type { StoreAdapter } from '../src/content/adapters/types';
import { ANCHOR_TIMEOUT_MS, FLOATING_ID, Placement, ROOT_ID } from '../src/content/anchor';

const GALLERY = '.gallery';
const adapter: StoreAdapter = {
  storeKey: 'sinsa_ni',
  isProductPage: () => true,
  readSelection: () => null,
  findAnchor: (doc) => doc.querySelector(GALLERY),
};

let clock = 0;
const now = () => clock;

beforeEach(() => {
  clock = 0;
  document.body.innerHTML = '<main><div class="column"><div class="gallery"></div><div class="tabs"></div></div></main>';
});

describe('Placement', () => {
  it('inserts #ptni-root right after the gallery', () => {
    const placement = new Placement(document, adapter, now);
    placement.ensure();
    expect(placement.root.id).toBe(ROOT_ID);
    expect(document.querySelector(GALLERY)?.nextElementSibling).toBe(placement.root);
    expect(placement.mode).toBe('anchored');
  });

  it('waits for the gallery up to the timeout before going floating', () => {
    document.body.innerHTML = '<main></main>';
    const placement = new Placement(document, adapter, now);
    placement.ensure();
    expect(placement.mode).toBe('pending');
    clock = ANCHOR_TIMEOUT_MS - 1;
    placement.ensure();
    expect(placement.mode).toBe('pending');
    clock = ANCHOR_TIMEOUT_MS;
    placement.ensure();
    expect(placement.mode).toBe('floating');
    expect(document.getElementById(FLOATING_ID)?.contains(placement.root)).toBe(true);
  });

  it('lets the floating panel collapse and expand', () => {
    document.body.innerHTML = '<main></main>';
    const placement = new Placement(document, adapter, now);
    clock = ANCHOR_TIMEOUT_MS;
    placement.ensure();
    const shadow = document.getElementById(FLOATING_ID)!.shadowRoot!;
    const toggle = shadow.querySelector<HTMLButtonElement>('.toggle')!;
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(shadow.querySelector<HTMLElement>('.body')!.hidden).toBe(true);
    toggle.click();
    expect(shadow.querySelector<HTMLElement>('.body')!.hidden).toBe(false);
  });

  it('moves from the floating panel to the gallery once it appears', () => {
    document.body.innerHTML = '<main></main>';
    const placement = new Placement(document, adapter, now);
    clock = ANCHOR_TIMEOUT_MS;
    placement.ensure();
    document.querySelector('main')!.innerHTML = '<div class="gallery"></div>';
    placement.ensure();
    expect(placement.mode).toBe('anchored');
    expect(document.getElementById(FLOATING_ID)).toBeNull();
  });

  it('re-inserts the widget when the store re-renders and drops it', () => {
    const placement = new Placement(document, adapter, now);
    placement.ensure();
    document.querySelector('.column')!.innerHTML = '<div class="gallery"></div>';
    expect(placement.root.isConnected).toBe(false);
    placement.ensure();
    expect(document.querySelector(GALLERY)?.nextElementSibling).toBe(placement.root);
  });

  it('leaves the widget alone when the store adds siblings after the gallery', () => {
    const placement = new Placement(document, adapter, now);
    placement.ensure();
    const extra = document.createElement('div');
    document.querySelector(GALLERY)!.after(extra);
    placement.ensure();
    expect(extra.nextElementSibling).toBe(placement.root);
  });

  it('removes everything it added', () => {
    const placement = new Placement(document, adapter, now);
    placement.ensure();
    placement.remove();
    expect(document.getElementById(ROOT_ID)).toBeNull();
    expect(document.getElementById(FLOATING_ID)).toBeNull();
  });
});
