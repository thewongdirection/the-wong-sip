import { ACCESS_JWT_HEADER, resetJwksCache } from '../src/server/accessAuth';
import type { Env } from '../src/server/config';
import { isSameOrigin } from '../src/server/guard';
import { handleTokenRequest } from '../src/server/tokenHandler';
import {
  API_KEY,
  AUD,
  CERTS_URL,
  createSigner,
  CREDENTIAL_ID,
  LOGIN_TOKEN,
  NOW_MS,
  OWNER_EMAIL,
  TEAM_DOMAIN,
  validClaims,
  type TestSigner,
} from './helpers';

const TOKEN_URL = 'https://the-wong-sip.pages.dev/api/token';

const ENV: Env = {
  TELNYX_API_KEY: API_KEY,
  TELNYX_CREDENTIAL_ID: CREDENTIAL_ID,
  CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
  CF_ACCESS_AUD: AUD,
  ALLOWED_EMAILS: OWNER_EMAIL,
};

let signer: TestSigner;

beforeAll(async () => {
  signer = await createSigner();
});

beforeEach(() => {
  resetJwksCache();
});

function makeFetch(telnyx: () => Response | Promise<Response>, certs?: () => Response | Promise<Response>) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url === CERTS_URL) {
      return certs ? certs() : new Response(JSON.stringify({ keys: [signer.publicJwk] }), { status: 200 });
    }
    if (url.startsWith('https://api.telnyx.com/')) return telnyx();
    return new Response('unexpected', { status: 500 });
  });
}

function makeLog() {
  return { warn: vi.fn(), error: vi.fn() };
}

function post(headers: Record<string, string> = {}) {
  return new Request(TOKEN_URL, { method: 'POST', headers });
}

async function signedRequest(claims = validClaims(), extraHeaders: Record<string, string> = {}) {
  return post({ [ACCESS_JWT_HEADER]: await signer.sign(claims), ...extraHeaders });
}

function allLogText(log: ReturnType<typeof makeLog>): string {
  return [...log.warn.mock.calls, ...log.error.mock.calls].flat().map(String).join('\n');
}

describe('handleTokenRequest', () => {
  it('returns a calling token for the signed-in owner, uncached', async () => {
    const fetchFn = makeFetch(() => new Response(LOGIN_TOKEN, { status: 201 }));
    const response = await handleTokenRequest(await signedRequest(), ENV, { fetchFn, now: NOW_MS, log: makeLog() });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Type')).toMatch(/application\/json/);
    expect(await response.json()).toEqual({ token: LOGIN_TOKEN });
  });

  it('includes the caller number when one is set', async () => {
    const fetchFn = makeFetch(() => new Response(LOGIN_TOKEN, { status: 201 }));
    const env = { ...ENV, TELNYX_CALLER_NUMBER: '+65 3123 4567' };
    const response = await handleTokenRequest(await signedRequest(), env, { fetchFn, now: NOW_MS, log: makeLog() });
    expect(await response.json()).toEqual({ token: LOGIN_TOKEN, callerNumber: '+6531234567' });
  });

  it.each(['GET', 'PUT', 'DELETE'])('rejects %s with 405', async (method) => {
    const request = new Request(TOKEN_URL, { method });
    const response = await handleTokenRequest(request, ENV, { log: makeLog() });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('POST');
  });

  it('returns 500 and logs only variable names when configuration is missing', async () => {
    const log = makeLog();
    const response = await handleTokenRequest(await signedRequest(), { TELNYX_API_KEY: API_KEY }, { log });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Server is not configured' });
    const logged = allLogText(log);
    expect(logged).toContain('TELNYX_CREDENTIAL_ID');
    expect(logged).not.toContain(API_KEY);
  });

  it('returns 401 without the Access header and never calls Telnyx', async () => {
    const fetchFn = makeFetch(() => new Response(LOGIN_TOKEN));
    const response = await handleTokenRequest(post(), ENV, { fetchFn, now: NOW_MS, log: makeLog() });
    expect(response.status).toBe(401);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('returns 403 for a disallowed email and never calls Telnyx', async () => {
    const fetchFn = makeFetch(() => new Response(LOGIN_TOKEN));
    const log = makeLog();
    const request = await signedRequest(validClaims({ email: 'someone@example.com' }));
    const jwt = request.headers.get(ACCESS_JWT_HEADER)!;
    const response = await handleTokenRequest(request, ENV, { fetchFn, now: NOW_MS, log });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Not allowed' });
    expect(fetchFn.mock.calls.some(([url]) => String(url).includes('telnyx'))).toBe(false);
    expect(allLogText(log)).not.toContain(jwt);
  });

  it('returns 403 for a forged token', async () => {
    const forger = await createSigner(signer.kid);
    const fetchFn = makeFetch(() => new Response(LOGIN_TOKEN));
    const request = await post({ [ACCESS_JWT_HEADER]: await forger.sign(validClaims()) });
    const response = await handleTokenRequest(request, ENV, { fetchFn, now: NOW_MS, log: makeLog() });
    expect(response.status).toBe(403);
  });

  it('accepts a request from its own page', async () => {
    const fetchFn = makeFetch(() => new Response(LOGIN_TOKEN, { status: 201 }));
    const request = await signedRequest(validClaims(), {
      Origin: 'https://the-wong-sip.pages.dev',
      'Sec-Fetch-Site': 'same-origin',
    });
    const response = await handleTokenRequest(request, ENV, { fetchFn, now: NOW_MS, log: makeLog() });
    expect(response.status).toBe(200);
  });

  it.each([
    [{ Origin: 'https://evil.example.com' }],
    [{ Origin: 'null' }],
    [{ 'Sec-Fetch-Site': 'cross-site' }],
    [{ 'Sec-Fetch-Site': 'same-site' }],
  ])('returns 403 for a cross-origin request %j and never calls out', async (headers) => {
    const fetchFn = makeFetch(() => new Response(LOGIN_TOKEN, { status: 201 }));
    const response = await handleTokenRequest(await signedRequest(validClaims(), headers), ENV, {
      fetchFn,
      now: NOW_MS,
      log: makeLog(),
    });
    expect(response.status).toBe(403);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('returns 503 when the sign-in keys cannot be loaded', async () => {
    const log = makeLog();
    const fetchFn = makeFetch(
      () => new Response(LOGIN_TOKEN, { status: 201 }),
      () => new Response('down', { status: 502 }),
    );
    const response = await handleTokenRequest(await signedRequest(), ENV, { fetchFn, now: NOW_MS, log });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Sign-in check unavailable' });
    expect(log.error).toHaveBeenCalled();
    expect(fetchFn.mock.calls.some(([url]) => String(url).includes('telnyx'))).toBe(false);
  });

  it('returns 500 for a team domain outside cloudflareaccess.com', async () => {
    const fetchFn = makeFetch(() => new Response(LOGIN_TOKEN, { status: 201 }));
    const env = { ...ENV, CF_ACCESS_TEAM_DOMAIN: 'attacker.example.com' };
    const response = await handleTokenRequest(await signedRequest(), env, { fetchFn, now: NOW_MS, log: makeLog() });
    expect(response.status).toBe(500);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('returns a generic 502 when Telnyx refuses, without leaking details', async () => {
    const log = makeLog();
    const fetchFn = makeFetch(() => new Response(`invalid key ${API_KEY}`, { status: 401 }));
    const response = await handleTokenRequest(await signedRequest(), ENV, { fetchFn, now: NOW_MS, log });
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).toBe(JSON.stringify({ error: 'Could not get a calling token' }));
    expect(allLogText(log)).toContain('401');
    expect(allLogText(log)).not.toContain(API_KEY);
  });

  it('never includes the API key in any response', async () => {
    const scenarios: Array<[Request, Env]> = [
      [await signedRequest(), ENV],
      [post(), ENV],
      [await signedRequest(), { ...ENV, ALLOWED_EMAILS: '' }],
    ];
    for (const [request, env] of scenarios) {
      const fetchFn = makeFetch(() => new Response(LOGIN_TOKEN, { status: 201 }));
      const response = await handleTokenRequest(request, env, { fetchFn, now: NOW_MS, log: makeLog() });
      expect(await response.text()).not.toContain(API_KEY);
    }
  });
});

describe('isSameOrigin', () => {
  it('allows requests without Origin or Sec-Fetch-Site headers', () => {
    expect(isSameOrigin(new Request(TOKEN_URL, { method: 'POST' }))).toBe(true);
  });
});
