/**
 * Verifies the Cloudflare Access JWT that Access adds to every request
 * (header `Cf-Access-Jwt-Assertion`).
 *
 * Access already blocks unauthenticated visitors at the edge; this check is
 * defence in depth so the token function stays closed even if the Access
 * policy is misconfigured or the function is reached another way
 * (for example a *.pages.dev preview address).
 */
import { base64UrlToBytes, base64UrlToJson } from './base64url';

export const ACCESS_JWT_HEADER = 'Cf-Access-Jwt-Assertion';

/** Tolerance for clock differences when checking exp / nbf, in seconds. */
const CLOCK_SKEW_SECONDS = 60;
/** How long fetched signing keys are reused before fetching again. */
export const JWKS_CACHE_MS = 10 * 60 * 1000;
/** Minimum gap between refetches triggered by an unknown key id. */
export const FORCED_REFRESH_MIN_MS = 30 * 1000;
const KEYS_FETCH_TIMEOUT_MS = 5_000;
export const TEAM_DOMAIN_PATTERN = /^[a-z0-9-]+\.cloudflareaccess\.com$/;

/** The token was checked and rejected (maps to 403). */
export class AuthError extends Error {
  override name = 'AuthError';
}

/** The signing keys could not be loaded, so nothing could be checked (maps to 503). */
export class KeyFetchError extends Error {
  override name = 'KeyFetchError';
}

export interface VerifyOptions {
  teamDomain: string;
  aud: string;
  allowedEmails: ReadonlySet<string>;
  /** Current time in milliseconds; injectable for tests. */
  now?: number;
  fetchFn?: typeof fetch;
}

export interface AccessIdentity {
  email: string;
}

interface SigningKey extends JsonWebKey {
  kid?: string;
}

interface JwtHeader {
  alg?: unknown;
  kid?: unknown;
}

interface JwtClaims {
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  nbf?: unknown;
  email?: unknown;
}

interface KeyCache {
  url: string;
  keys: SigningKey[];
  fetchedAt: number;
}

let keyCache: KeyCache | undefined;
let lastForcedRefreshAt = Number.NEGATIVE_INFINITY;
let inflight: { url: string; promise: Promise<SigningKey[]> } | undefined;

/** Clears all signing-key state. Exposed for tests. */
export function resetJwksCache(): void {
  keyCache = undefined;
  lastForcedRefreshAt = Number.NEGATIVE_INFINITY;
  inflight = undefined;
}

async function downloadSigningKeys(url: string, fetchFn: typeof fetch): Promise<SigningKey[]> {
  let response: Response;
  let body: { keys?: unknown } | undefined;
  try {
    response = await fetchFn(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(KEYS_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new KeyFetchError(`Access signing keys request failed (${response.status})`);
    }
    body = (await response.json()) as { keys?: unknown };
  } catch (error) {
    if (error instanceof KeyFetchError) throw error;
    throw new KeyFetchError('Could not fetch Access signing keys');
  }
  if (!body || !Array.isArray(body.keys)) {
    throw new KeyFetchError('Access signing keys response was malformed');
  }
  return body.keys.filter(
    (key): key is SigningKey =>
      typeof key === 'object' && key !== null && (key as SigningKey).kty === 'RSA' && typeof (key as SigningKey).kid === 'string',
  );
}

/** Loads signing keys, sharing one download between concurrent callers. */
async function loadSigningKeys(url: string, fetchFn: typeof fetch, now: number): Promise<SigningKey[]> {
  if (inflight?.url === url) return inflight.promise;
  const promise = downloadSigningKeys(url, fetchFn).then((keys) => {
    keyCache = { url, keys, fetchedAt: now };
    return keys;
  });
  inflight = { url, promise };
  try {
    return await promise;
  } finally {
    if (inflight?.promise === promise) inflight = undefined;
  }
}

async function findSigningKey(url: string, kid: string, fetchFn: typeof fetch, now: number): Promise<SigningKey | undefined> {
  const cacheFresh = keyCache?.url === url && now - keyCache.fetchedAt < JWKS_CACHE_MS;
  const keys = cacheFresh && keyCache ? keyCache.keys : await loadSigningKeys(url, fetchFn, now);
  const found = keys.find((key) => key.kid === kid);
  if (found || !cacheFresh) return found;

  // Keys may have rotated since they were cached. Refetch, but not more than
  // once per FORCED_REFRESH_MIN_MS, so junk key ids can't force a download
  // on every request.
  if (now - lastForcedRefreshAt < FORCED_REFRESH_MIN_MS) return undefined;
  lastForcedRefreshAt = now;
  const refreshed = await loadSigningKeys(url, fetchFn, now);
  return refreshed.find((key) => key.kid === kid);
}

function decodeSegment<T>(segment: string, what: string): T {
  try {
    const value = base64UrlToJson(segment);
    if (typeof value !== 'object' || value === null) throw new Error();
    return value as T;
  } catch {
    throw new AuthError(`Malformed token ${what}`);
  }
}

function audienceMatches(claim: unknown, expected: string): boolean {
  if (typeof claim === 'string') return claim === expected;
  if (Array.isArray(claim)) return claim.some((value) => value === expected);
  return false;
}

/**
 * Checks the claims. Runs before the signature check only to reject junk
 * without a network call; a token is accepted only after its signature is verified.
 */
function checkClaims(claims: JwtClaims, issuer: string, options: VerifyOptions, nowSeconds: number): string {
  if (claims.iss !== issuer) throw new AuthError('Wrong token issuer');
  if (!audienceMatches(claims.aud, options.aud)) throw new AuthError('Wrong token audience');
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_SECONDS <= nowSeconds) {
    throw new AuthError('Token expired');
  }
  if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf - CLOCK_SKEW_SECONDS > nowSeconds)) {
    throw new AuthError('Token not yet valid');
  }
  if (typeof claims.email !== 'string') throw new AuthError('Token has no email');
  const email = claims.email.trim().toLowerCase();
  if (!options.allowedEmails.has(email)) throw new AuthError('Email not allowed');
  return email;
}

async function signatureIsValid(jwk: SigningKey, signedPart: string, signature: Uint8Array<ArrayBuffer>): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, new TextEncoder().encode(signedPart));
  } catch {
    throw new AuthError('Token signature could not be checked');
  }
}

/**
 * Verifies an Access JWT and returns the signed-in identity.
 * Throws AuthError when the token is rejected and KeyFetchError when the
 * signing keys can't be loaded. Messages never contain the token.
 */
export async function verifyAccessJwt(token: string, options: VerifyOptions): Promise<AccessIdentity> {
  const now = options.now ?? Date.now();
  const fetchFn = options.fetchFn ?? fetch;

  if (!TEAM_DOMAIN_PATTERN.test(options.teamDomain)) {
    throw new AuthError('Access team domain is not a cloudflareaccess.com domain');
  }
  const issuer = `https://${options.teamDomain}`;

  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    throw new AuthError('Malformed token');
  }
  const [headerSegment, payloadSegment, signatureSegment] = parts as [string, string, string];
  const header = decodeSegment<JwtHeader>(headerSegment, 'header');
  const claims = decodeSegment<JwtClaims>(payloadSegment, 'payload');
  let signature: Uint8Array<ArrayBuffer>;
  try {
    signature = base64UrlToBytes(signatureSegment);
  } catch {
    throw new AuthError('Malformed token signature');
  }

  if (header.alg !== 'RS256') throw new AuthError('Unsupported token algorithm');
  if (typeof header.kid !== 'string' || header.kid === '') throw new AuthError('Token has no key id');
  const email = checkClaims(claims, issuer, options, Math.floor(now / 1000));

  const jwk = await findSigningKey(`${issuer}/cdn-cgi/access/certs`, header.kid, fetchFn, now);
  if (!jwk) throw new AuthError('Unknown signing key');
  if (!(await signatureIsValid(jwk, `${headerSegment}.${payloadSegment}`, signature))) {
    throw new AuthError('Invalid token signature');
  }
  return { email };
}
