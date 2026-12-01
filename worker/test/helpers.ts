import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import worker from '../src/index';
import type { Env } from '../src/env';

export const API_ORIGIN = 'https://api.price-tracker-vtex.test';

/** Calls the Worker and waits for its waitUntil work (cache writes, closing the DB client). */
export async function callApi(
  pathAndQuery: string,
  init: RequestInit & { origin?: string; env?: Env } = {},
): Promise<Response> {
  const request = new Request(`${init.origin ?? API_ORIGIN}${pathAndQuery}`, init);
  const ctx = createExecutionContext();
  const response = await worker.fetch(request as Request<unknown, IncomingRequestCfProperties>, init.env ?? env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

export function historyByUrl(productUrl: string): string {
  return `/v1/history?url=${encodeURIComponent(productUrl)}`;
}
