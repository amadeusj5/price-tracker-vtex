import type { ApiErrorResponse, HistoryResponse } from '../../packages/widget/src/types';

export type HistoryQuery = { url: string } | { store: string; sku: string };

export type FetchFailure = 'not_tracked_yet' | 'unsupported_store' | 'not_product' | 'unavailable';

export type FetchResult = { ok: true; data: HistoryResponse } | { ok: false; failure: FetchFailure };

const TIMEOUT_MS = 10_000;

export function historyEndpoint(apiBaseUrl: string, query: HistoryQuery): string {
  const params = new URLSearchParams('url' in query ? { url: query.url } : { store: query.store, sku: query.sku });
  return `${apiBaseUrl.replace(/\/+$/, '')}/v1/history?${params.toString()}`;
}

export async function fetchHistory(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  query: HistoryQuery,
  signal: AbortSignal,
): Promise<FetchResult> {
  // Manual combination: AbortSignal.any/timeout are missing in Safari before 17.4.
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetchImpl(historyEndpoint(apiBaseUrl, query), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      credentials: 'omit',
    });
  } catch (error) {
    if (signal.aborted) throw error;
    return { ok: false, failure: 'unavailable' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }

  const body = await readJson(response);

  if (response.ok) {
    if (isHistoryResponse(body)) return { ok: true, data: body };
    return { ok: false, failure: 'unavailable' };
  }

  return { ok: false, failure: failureFor(response.status, errorCode(body)) };
}

function failureFor(status: number, code: string | null): FetchFailure {
  if (status === 404 && code === 'not_tracked_yet') return 'not_tracked_yet';
  if (status === 400 && code === 'unsupported_store') return 'unsupported_store';
  if (status === 400 && code === 'invalid_params') return 'not_product';
  return 'unavailable';
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function errorCode(body: unknown): string | null {
  const error = (body as Partial<ApiErrorResponse> | null)?.error;
  return typeof error?.code === 'string' ? error.code : null;
}

function isHistoryResponse(body: unknown): body is HistoryResponse {
  const candidate = body as Partial<HistoryResponse> | null;
  return (
    typeof candidate?.store?.key === 'string' &&
    typeof candidate.sku?.sku_id === 'string' &&
    typeof candidate.product?.url === 'string' &&
    Array.isArray(candidate.series) &&
    Array.isArray(candidate.variants)
  );
}
