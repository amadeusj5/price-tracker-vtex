import type { ApiErrorResponse } from './contract';
import type { ApiError } from './errors';

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

// Browsers keep 200 and 404 for 1 minute; every other error is never cached.
export function cacheControlFor(status: number): string {
  if (status === 200 || status === 404) return 'public, max-age=60';
  return 'no-store';
}

// The edge copy can live long because its key changes with every successful run (handlers.ts).
export const EDGE_CACHE_CONTROL = 'public, max-age=21600';

export function jsonResponse(body: unknown, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControlFor(status),
      ...extraHeaders,
    },
  });
}

export function errorResponse(error: ApiError): Response {
  const body: ApiErrorResponse = { error: { code: error.code, message: error.message } };
  const extraHeaders: Record<string, string> = error.status === 405 ? { Allow: 'GET, OPTIONS' } : {};
  return jsonResponse(body, error.status, extraHeaders);
}

export function preflightResponse(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
