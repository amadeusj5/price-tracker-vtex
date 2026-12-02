import { ACCESS_TOKEN_HEADER, isValidTeamDomain, verifyAccessToken, type AccessConfig } from './access';
import type { Env } from './env';

// The page loads only its own files; data comes from /api on the same origin.
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  // Everything here is private: never kept by a shared cache.
  'Cache-Control': 'private, no-store',
};

function withSecurityHeaders(response: Response): Response {
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) secured.headers.set(name, value);
  return secured;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function plainResponse(text: string, status: number): Response {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

function accessConfig(env: Env): AccessConfig | null {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD || !isValidTeamDomain(env.ACCESS_TEAM_DOMAIN)) return null;
  return { teamDomain: env.ACCESS_TEAM_DOMAIN, audience: env.ACCESS_AUD };
}

export async function handleRequest(request: Request, env: Env, fetcher: typeof fetch = fetch, now: number = Date.now()): Promise<Response> {
  // Fails closed: without its Access settings the Worker serves nothing.
  const config = accessConfig(env);
  if (config === null) return plainResponse('Admin is not configured.', 503);

  const identity = await verifyAccessToken(request.headers.get(ACCESS_TOKEN_HEADER), config, fetcher, now);
  if (identity === null) return plainResponse('Forbidden.', 403);

  if (request.method !== 'GET' && request.method !== 'HEAD') return plainResponse('Method not allowed.', 405);

  const { pathname } = new URL(request.url);
  if (pathname === '/api/me') return jsonResponse({ email: identity.email });
  if (pathname.startsWith('/api/')) return jsonResponse({ error: 'not_found' }, 404);

  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return withSecurityHeaders(await handleRequest(request, env));
    } catch (error) {
      console.error('unhandled error', error);
      return withSecurityHeaders(plainResponse('Internal error.', 500));
    }
  },
} satisfies ExportedHandler<Env>;
