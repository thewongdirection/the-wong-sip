/** Test helpers: an RSA key pair that signs Cloudflare Access-style JWTs. */
import type { Mock } from 'vitest';

export const TEAM_DOMAIN = 'example-team.cloudflareaccess.com';
export const AUD = 'test-aud-tag';
export const OWNER_EMAIL = 'owner@example.com';
export const NOW_MS = Date.UTC(2026, 11, 3, 12, 0, 0);
export const NOW_S = Math.floor(NOW_MS / 1000);
export const CERTS_URL = `https://${TEAM_DOMAIN}/cdn-cgi/access/certs`;

/** Fake Telnyx values. None of these are real credentials. */
export const API_KEY = 'fake-key-fake-key';
export const CREDENTIAL_ID = 'abc12345-0000-4000-8000-123456789abc';
/** Shaped like a JWT (three dot-separated parts) but plainly fake, so secret scanners don't flag it. */
export const LOGIN_TOKEN = ['fake', 'login', 'token'].join('.');

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function jsonToBase64Url(value: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

export interface TestSigner {
  kid: string;
  publicJwk: JsonWebKey & { kid: string };
  sign(claims: Record<string, unknown>, header?: Record<string, unknown>): Promise<string>;
}

export async function createSigner(kid = 'key-1'): Promise<TestSigner> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const exported = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicJwk = { ...exported, kid };

  return {
    kid,
    publicJwk,
    async sign(claims, header = {}) {
      const h = jsonToBase64Url({ alg: 'RS256', typ: 'JWT', kid, ...header });
      const p = jsonToBase64Url(claims);
      const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${h}.${p}`));
      return `${h}.${p}.${bytesToBase64Url(new Uint8Array(signature))}`;
    },
  };
}

export function validClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: `https://${TEAM_DOMAIN}`,
    aud: [AUD],
    email: OWNER_EMAIL,
    iat: NOW_S - 30,
    nbf: NOW_S - 30,
    exp: NOW_S + 3600,
    ...overrides,
  };
}

/** A fetch stub that serves the given keys at the Access certs URL. */
export function certsFetch(keys: JsonWebKey[]): Mock<typeof fetch> {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url === CERTS_URL) {
      return new Response(JSON.stringify({ keys }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  });
}
