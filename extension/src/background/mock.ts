import { HISTORY_FIXTURES } from '@price-tracker-vtex/widget/fixtures';
import type { HistoryResponse } from '@price-tracker-vtex/widget';
import type { HistoryRequest, HistoryResult } from '../messages';

const fixtures = Object.values(HISTORY_FIXTURES) as HistoryResponse[];

/**
 * Development only (PTNI_MOCK=1): answers from the widget fixtures so the extension can be tried before the
 * Worker exists. Products without a fixture get not_tracked_yet, never invented history.
 */
export async function mockHistory(request: HistoryRequest): Promise<HistoryResult> {
  await new Promise((resolve) => setTimeout(resolve, 150));
  const match = fixtures.find((fixture) => {
    if (fixture.store.key !== request.storeKey) return false;
    if (request.skuId) return fixture.sku.sku_id === request.skuId;
    return new URL(fixture.product.url).pathname === new URL(request.url).pathname;
  });
  if (!match) return { status: 'not_tracked_yet' };
  return { status: 'ok', data: { ...match, current: { ...match.current, checked_at: new Date().toISOString() } } };
}
