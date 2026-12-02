// Checks the token Cloudflare Access puts on every request it lets through, so the Worker refuses
// anything that did not come through Access (a misconfigured or disabled application included).

export interface AccessConfig {
  teamDomain: string;
  audience: string;
}

export interface AccessIdentity {
  email: string;
}

interface Jwk {
  kid: string;
  kty: string;
  alg?: string;
  n: string;
  e: string;
}

interface JwtHeader {
  alg?: string;
  kid?: string;
}

interface JwtPayload {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  email?: string;
}

export const ACCESS_TOKEN_HEADER = 'Cf-Access-Jwt-Assertion';

// Access rotates its keys every few weeks and keeps the old one valid for a while.
const KEYS_TTL_MS = 60 * 60 * 1000;
// Tolerated clock difference between Access and the Worker.
const CLOCK_SKEW_S = 60;

interface KeyCache {
  teamDomain: string;
  fetchedAt: number;
  keys: Map<string, CryptoKey>;
}

let keyCache: KeyCache | null = null;

export function resetAccessKeyCache(): void {
  keyCache = null;
}

export function isValidTeamDomain(teamDomain: string): boolean {
  return /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain);
}

async function fetchKeys(teamDomain: string, fetcher: typeof fetch): Promise<Map<string, CryptoKey>> {
  const response = await fetcher(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error(`Access certs returned ${response.status}`);
  const body = (await response.json()) as { keys?: Jwk[] };
  const keys = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (jwk.kty !== 'RSA') continue;
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    keys.set(jwk.kid, key);
  }
  return keys;
}

async function keyFor(kid: string, teamDomain: string, fetcher: typeof fetch, now: number): Promise<CryptoKey | null> {
  const cacheIsFresh = keyCache !== null && keyCache.teamDomain === teamDomain && now - keyCache.fetchedAt < KEYS_TTL_MS;
  if (cacheIsFresh && keyCache!.keys.has(kid)) return keyCache!.keys.get(kid)!;

  // An unknown kid may be a freshly rotated key, so refetch once before refusing.
  keyCache = { teamDomain, fetchedAt: now, keys: await fetchKeys(teamDomain, fetcher) };
  return keyCache.keys.get(kid) ?? null;
}

function base64UrlToBytes(text: string): Uint8Array {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson<T>(part: string): T {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(part))) as T;
}

/** The viewer's identity when the request carries a valid Access token for this application, else null. */
export async function verifyAccessToken(
  token: string | null,
  config: AccessConfig,
  fetcher: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<AccessIdentity | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;

  let header: JwtHeader;
  let payload: JwtPayload;
  try {
    header = decodeJson<JwtHeader>(headerPart);
    payload = decodeJson<JwtPayload>(payloadPart);
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || !header.kid) return null;

  const key = await keyFor(header.kid, config.teamDomain, fetcher, now);
  if (key === null) return null;

  const signedContent = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signatureIsValid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, base64UrlToBytes(signaturePart), signedContent);
  if (!signatureIsValid) return null;

  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(config.audience)) return null;
  if (payload.iss !== `https://${config.teamDomain}`) return null;

  const nowSeconds = Math.floor(now / 1000);
  if (typeof payload.exp !== 'number' || payload.exp + CLOCK_SKEW_S < nowSeconds) return null;
  if (typeof payload.nbf === 'number' && payload.nbf - CLOCK_SKEW_S > nowSeconds) return null;

  if (typeof payload.email !== 'string' || payload.email === '') return null;
  return { email: payload.email };
}
