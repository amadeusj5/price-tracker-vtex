import { beforeEach, describe, expect, it } from 'vitest';
import { resetAccessKeyCache, verifyAccessToken, type AccessConfig } from '../src/access';
import { handleRequest } from '../src/index';
import type { Env } from '../src/env';

const TEAM = 'example-team.cloudflareaccess.com';
const AUD = 'aud-tag-123';
const CONFIG: AccessConfig = { teamDomain: TEAM, audience: AUD };
const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const NOW_S = Math.floor(NOW / 1000);

function base64Url(bytes: Uint8Array | string): string {
  const raw = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  let binary = '';
  for (const byte of raw) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function newSigningKey(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  return { kid, privateKey: pair.privateKey, jwk: { kid, kty: 'RSA', alg: 'RS256', n: jwk.n!, e: jwk.e! } };
}

type SigningKey = Awaited<ReturnType<typeof newSigningKey>>;

async function sign(key: SigningKey, payload: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
  const head = base64Url(JSON.stringify({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header }));
  const body = base64Url(JSON.stringify(payload));
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${base64Url(new Uint8Array(signature))}`;
}

function validPayload(overrides: Record<string, unknown> = {}) {
  return { aud: [AUD], iss: `https://${TEAM}`, email: 'me@example.com', exp: NOW_S + 3600, iat: NOW_S, ...overrides };
}

function certsFetcher(keys: SigningKey[], calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ keys: keys.map((key) => key.jwk) }), { status: 200 });
  }) as typeof fetch;
}

let key: SigningKey;

beforeEach(async () => {
  resetAccessKeyCache();
  key ??= await newSigningKey('key-1');
});

describe('verifyAccessToken', () => {
  it('returns the email of a token signed by the team for this application', async () => {
    const token = await sign(key, validPayload());
    expect(await verifyAccessToken(token, CONFIG, certsFetcher([key]), NOW)).toEqual({ email: 'me@example.com' });
  });

  it('accepts a single audience string', async () => {
    const token = await sign(key, validPayload({ aud: AUD }));
    expect(await verifyAccessToken(token, CONFIG, certsFetcher([key]), NOW)).toEqual({ email: 'me@example.com' });
  });

  it('fetches the keys from the team certs endpoint', async () => {
    const calls: string[] = [];
    await verifyAccessToken(await sign(key, validPayload()), CONFIG, certsFetcher([key], calls), NOW);
    expect(calls).toEqual([`https://${TEAM}/cdn-cgi/access/certs`]);
  });

  it('refuses a missing or malformed token', async () => {
    expect(await verifyAccessToken(null, CONFIG, certsFetcher([key]), NOW)).toBeNull();
    expect(await verifyAccessToken('not-a-jwt', CONFIG, certsFetcher([key]), NOW)).toBeNull();
    expect(await verifyAccessToken('a.b.c', CONFIG, certsFetcher([key]), NOW)).toBeNull();
  });

  it('refuses a token signed by a key the team does not publish', async () => {
    const stranger = await newSigningKey('key-1');
    const token = await sign(stranger, validPayload());
    expect(await verifyAccessToken(token, CONFIG, certsFetcher([key]), NOW)).toBeNull();
  });

  it('refuses a token whose payload was changed after signing', async () => {
    const token = await sign(key, validPayload());
    const [head, , signature] = token.split('.');
    const forged = `${head}.${base64Url(JSON.stringify(validPayload({ email: 'attacker@example.com' })))}.${signature}`;
    expect(await verifyAccessToken(forged, CONFIG, certsFetcher([key]), NOW)).toBeNull();
  });

  it('refuses a token for another application', async () => {
    const token = await sign(key, validPayload({ aud: ['other-aud'] }));
    expect(await verifyAccessToken(token, CONFIG, certsFetcher([key]), NOW)).toBeNull();
  });

  it('refuses a token issued by another team', async () => {
    const token = await sign(key, validPayload({ iss: 'https://other-team.cloudflareaccess.com' }));
    expect(await verifyAccessToken(token, CONFIG, certsFetcher([key]), NOW)).toBeNull();
  });

  it('refuses an expired token, beyond one minute of clock skew', async () => {
    const withinSkew = await sign(key, validPayload({ exp: NOW_S - 30 }));
    const expired = await sign(key, validPayload({ exp: NOW_S - 120 }));
    expect(await verifyAccessToken(withinSkew, CONFIG, certsFetcher([key]), NOW)).not.toBeNull();
    expect(await verifyAccessToken(expired, CONFIG, certsFetcher([key]), NOW)).toBeNull();
  });

  it('refuses a token that is not valid yet', async () => {
    const token = await sign(key, validPayload({ nbf: NOW_S + 600 }));
    expect(await verifyAccessToken(token, CONFIG, certsFetcher([key]), NOW)).toBeNull();
  });

  it('refuses a token without an expiry or an email', async () => {
    const noExp = await sign(key, validPayload({ exp: undefined }));
    const noEmail = await sign(key, validPayload({ email: undefined }));
    expect(await verifyAccessToken(noExp, CONFIG, certsFetcher([key]), NOW)).toBeNull();
    expect(await verifyAccessToken(noEmail, CONFIG, certsFetcher([key]), NOW)).toBeNull();
  });

  it('refuses a token that is not RS256', async () => {
    const token = await sign(key, validPayload(), { alg: 'HS256' });
    expect(await verifyAccessToken(token, CONFIG, certsFetcher([key]), NOW)).toBeNull();
  });

  it('refetches the keys once when the token names a rotated key', async () => {
    const rotated = await newSigningKey('key-2');
    const calls: string[] = [];
    await verifyAccessToken(await sign(key, validPayload()), CONFIG, certsFetcher([key], calls), NOW);
    const result = await verifyAccessToken(await sign(rotated, validPayload()), CONFIG, certsFetcher([key, rotated], calls), NOW);
    expect(result).toEqual({ email: 'me@example.com' });
    expect(calls).toHaveLength(2);
  });

  it('reuses the cached keys for a known key', async () => {
    const calls: string[] = [];
    const fetcher = certsFetcher([key], calls);
    await verifyAccessToken(await sign(key, validPayload()), CONFIG, fetcher, NOW);
    await verifyAccessToken(await sign(key, validPayload()), CONFIG, fetcher, NOW + 1000);
    expect(calls).toHaveLength(1);
  });
});

describe('handleRequest', () => {
  const assets = { fetch: async () => new Response('<html>page</html>', { status: 200 }) } as unknown as Fetcher;
  const hyperdrive = { connectionString: 'postgres://unused' } as Hyperdrive;
  const env: Env = { ASSETS: assets, HYPERDRIVE: hyperdrive, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };

  async function request(path: string, token: string | null, method = 'GET'): Promise<Request> {
    const headers: Record<string, string> = token ? { 'Cf-Access-Jwt-Assertion': token } : {};
    return new Request(`https://admin.example.workers.dev${path}`, { method, headers });
  }

  it('answers 503 to everything while the Access settings are missing or invalid', async () => {
    const token = await sign(key, validPayload());
    for (const broken of [{ ACCESS_AUD: AUD }, { ACCESS_TEAM_DOMAIN: TEAM }, { ACCESS_TEAM_DOMAIN: 'evil.example.com', ACCESS_AUD: AUD }]) {
      const response = await handleRequest(await request('/', token), { ASSETS: assets, HYPERDRIVE: hyperdrive, ...broken }, certsFetcher([key]), NOW);
      expect(response.status).toBe(503);
    }
  });

  it('answers 403 without a valid Access token, for the page and the API', async () => {
    for (const path of ['/', '/api/me', '/styles.css']) {
      const response = await handleRequest(await request(path, null), env, certsFetcher([key]), NOW);
      expect(response.status).toBe(403);
    }
  });

  it('serves the page to a viewer Access let through', async () => {
    const response = await handleRequest(await request('/', await sign(key, validPayload())), env, certsFetcher([key]), NOW);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<html>page</html>');
  });

  it('returns the viewer email from /api/me', async () => {
    const response = await handleRequest(await request('/api/me', await sign(key, validPayload())), env, certsFetcher([key]), NOW);
    expect(await response.json()).toEqual({ email: 'me@example.com' });
  });

  it('answers 400 to a range the dashboard does not offer', async () => {
    const token = await sign(key, validPayload());
    for (const days of ['14', 'abc', '-1']) {
      const response = await handleRequest(await request(`/api/changes?days=${days}`, token), env, certsFetcher([key]), NOW);
      expect(response.status).toBe(400);
    }
  });

  it('answers 400 to a store that is not in config/stores.yaml', async () => {
    const token = await sign(key, validPayload());
    for (const path of ['/api/changes?store=nope', '/api/runs?store=SINSA_NI', "/api/searches?store=sinsa_ni'--", '/api/github-runs?store=x']) {
      expect((await handleRequest(await request(path, token), env, certsFetcher([key]), NOW)).status).toBe(400);
    }
  });

  it('answers 400 to a page number out of range', async () => {
    const token = await sign(key, validPayload());
    for (const path of ['/api/runs?page=0', '/api/runs?page=1.5', '/api/github-runs?page=51']) {
      expect((await handleRequest(await request(path, token), env, certsFetcher([key]), NOW)).status).toBe(400);
    }
  });

  it('says the analytics cards are not configured while the Cloudflare secrets are missing', async () => {
    const token = await sign(key, validPayload());
    for (const path of ['/api/searches', '/api/visits']) {
      const response = await handleRequest(await request(path, token), env, certsFetcher([key]), NOW);
      expect(((await response.json()) as { data: { configured: boolean } }).data).toEqual({ configured: false });
    }
  });

  it('says GitHub is not configured while GITHUB_TOKEN is missing', async () => {
    const response = await handleRequest(await request('/api/github-runs', await sign(key, validPayload())), env, certsFetcher([key]), NOW);
    expect(((await response.json()) as { data: { configured: boolean } }).data.configured).toBe(false);
  });

  it('answers 404 to an unknown API path and 405 to writes', async () => {
    const token = await sign(key, validPayload());
    expect((await handleRequest(await request('/api/nope', token), env, certsFetcher([key]), NOW)).status).toBe(404);
    expect((await handleRequest(await request('/api/me', token, 'POST'), env, certsFetcher([key]), NOW)).status).toBe(405);
  });
});
