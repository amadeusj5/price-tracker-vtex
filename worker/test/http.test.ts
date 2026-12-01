import { env } from 'cloudflare:workers';
import postgres from 'postgres';
import { describe, expect, it, vi } from 'vitest';
import type { HealthResponse } from '../src/contract';
import { callApi } from './helpers';

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

describe('routing, methods and CORS', () => {
  it('OPTIONS on any path → 204 with the CORS headers', async () => {
    const response = await callApi('/anything', { method: 'OPTIONS' });
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('GET, OPTIONS');
    expect(response.headers.get('Access-Control-Max-Age')).toBe('86400');
  });

  it('any method other than GET or OPTIONS → 405 method_not_allowed, not cached', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
      const response = await callApi('/v1/history?store=sinsa_ni&sku=100397771', { method });
      expect(response.status, method).toBe(405);
      expect(response.headers.get('Allow')).toBe('GET, OPTIONS');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      if (method !== 'HEAD') expect(await errorCode(response)).toBe('method_not_allowed');
    }
  });

  it('an unknown route → 404 not_found with CORS headers', async () => {
    const response = await callApi('/v2/history');
    expect(response.status).toBe(404);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await errorCode(response)).toBe('not_found');
  });

  it('invalid params → 400 invalid_params, not cached', async () => {
    const response = await callApi('/v1/history?store=sinsa_ni&sku=abc');
    expect(response.status).toBe(400);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await errorCode(response)).toBe('invalid_params');
  });

  it('a database failure → 500 internal without details; details go to console.error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const brokenEnv = {
      get HYPERDRIVE(): Hyperdrive {
        throw new Error('connect ECONNREFUSED 127.0.0.1:5432 (postgres)');
      },
    };
    const response = await callApi('/v1/history?store=sinsa_ni&sku=424242', {
      env: brokenEnv,
      origin: 'https://broken-db.price-tracker-vtex.test',
    });
    expect(response.status).toBe(500);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = await response.json();
    expect(body).toEqual({ error: { code: 'internal', message: expect.any(String) } });
    expect(JSON.stringify(body)).not.toMatch(/127\.0\.0\.1|ECONNREFUSED|postgres/i);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

// The seed keeps both stores succeeding every 6 h (UTC) from 2026-11-30 18:00 up to the moment the tests run.
function lastSeededRun(now: Date): string {
  const sixHours = 6 * 60 * 60 * 1000;
  const lastRun = Math.max(Date.parse('2026-11-30T18:00:00Z'), Math.floor(now.getTime() / sixHours) * sixHours);
  return new Date(lastRun).toISOString().replace('.000Z', 'Z');
}

describe('GET /v1/health', () => {
  it('reports the last successful run and active SKUs per configured store', async () => {
    const lastRun = lastSeededRun(new Date());
    const response = await callApi('/v1/health');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect((await response.json()) as HealthResponse).toEqual({
      stores: [
        { key: 'sinsa_ni', last_success_at: lastRun, skus_active: 4 },
        { key: 'siman_ni', last_success_at: lastRun, skus_active: 2 },
        // Configured but not in the seed: no run yet.
        { key: 'walmart_ni', last_success_at: null, skus_active: 0 },
        { key: 'launion_ni', last_success_at: null, skus_active: 0 },
      ],
    });
  });
});

describe('database role', () => {
  it('the Worker connects with a role that cannot write', async () => {
    const sql = postgres(env.HYPERDRIVE.connectionString, { max: 1, fetch_types: false });
    await expect(sql`UPDATE skus SET current_price = 1 WHERE sku_id = '100397771'`).rejects.toThrow(/permission denied/);
  });
});
