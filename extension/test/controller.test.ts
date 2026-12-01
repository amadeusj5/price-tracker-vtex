import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_FIXTURES } from '@price-tracker-vtex/widget/fixtures';
import type { HistoryResponse } from '@price-tracker-vtex/widget';
import { PageController } from '../src/content/controller';
import type { HistoryRequest, HistoryResult } from '../src/messages';

const SINSA_URL = 'https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p';
const OTHER_URL = 'https://www.sinsa.com.ni/concremaster-drytec-3000psi-425-kg-152382263/p';
const cement = HISTORY_FIXTURES['sinsa-no-variants'] as HistoryResponse;

interface Pending {
  request: HistoryRequest;
  resolve: (result: HistoryResult) => void;
}

let pending: Pending[];
let controller: PageController;

function requestHistory(request: HistoryRequest): Promise<HistoryResult> {
  return new Promise((resolve) => pending.push({ request, resolve }));
}

const root = () => document.getElementById('ptni-root');
const widgetText = () => root()?.shadowRoot?.textContent?.replace(/\s+/g, ' ') ?? '';

beforeEach(() => {
  pending = [];
  document.body.innerHTML = '<main><div class="vtex-store-components-3-x-productImagesContainer"></div></main>';
  controller = new PageController(document, requestHistory);
});

afterEach(() => {
  controller.teardown();
});

describe('PageController', () => {
  it('shows the loading state, then the history', async () => {
    controller.handleUrl(SINSA_URL);
    expect(root()?.dataset.state).toBe('loading');
    expect(pending[0].request).toEqual({ type: 'history', url: SINSA_URL, storeKey: 'sinsa_ni', skuId: null });
    pending[0].resolve({ status: 'ok', data: cement });
    await vi.waitFor(() => expect(root()?.dataset.state).toBe('ok'));
    expect(widgetText()).toContain('Rastreando desde');
  });

  it('never shows the previous product when its answer arrives late', async () => {
    controller.handleUrl(SINSA_URL);
    controller.handleUrl(OTHER_URL);
    pending[1].resolve({ status: 'not_tracked_yet' });
    await vi.waitFor(() => expect(root()?.dataset.state).toBe('not_tracked_yet'));
    pending[0].resolve({ status: 'ok', data: cement });
    await Promise.resolve();
    await Promise.resolve();
    expect(root()?.dataset.slug).toBe('concremaster-drytec-3000psi-425-kg-152382263');
    expect(root()?.dataset.state).toBe('not_tracked_yet');
    expect(widgetText()).toContain('Todavía no tenemos historial');
  });

  it('does not refetch when the URL has not changed', () => {
    controller.handleUrl(SINSA_URL);
    controller.handleUrl(SINSA_URL);
    expect(pending).toHaveLength(1);
  });

  it('removes the widget when leaving product pages', () => {
    controller.handleUrl(SINSA_URL);
    controller.handleUrl('https://www.sinsa.com.ni/construccion');
    expect(root()).toBeNull();
  });

  it('does nothing on hosts that are not configured stores', () => {
    controller.handleUrl('https://example.com/producto/p');
    expect(root()).toBeNull();
    expect(pending).toHaveLength(0);
  });

  it('shows the error state and retries when asked', async () => {
    controller.handleUrl(SINSA_URL);
    pending[0].resolve({ status: 'error', error: 'network' });
    await vi.waitFor(() => expect(root()?.dataset.state).toBe('error'));
    expect(widgetText()).toContain('No pudimos cargar el historial');
    root()!.shadowRoot!.querySelector<HTMLButtonElement>('.retry')!.click();
    expect(pending).toHaveLength(2);
    pending[1].resolve({ status: 'ok', data: cement });
    await vi.waitFor(() => expect(root()?.dataset.state).toBe('ok'));
  });

  it('treats a failed message to the background as an error', async () => {
    const failing = new PageController(document, () => Promise.reject(new Error('Extension context invalidated.')));
    failing.handleUrl(SINSA_URL);
    await vi.waitFor(() => expect(root()?.dataset.state).toBe('error'));
    failing.teardown();
  });
});
