import { AuthError, FORCED_REFRESH_MIN_MS, JWKS_CACHE_MS, KeyFetchError, resetJwksCache, verifyAccessJwt } from '../src/server/accessAuth';
import { AUD, CERTS_URL, certsFetch, createSigner, jsonToBase64Url, NOW_MS, NOW_S, OWNER_EMAIL, TEAM_DOMAIN, validClaims, type TestSigner } from './helpers';

let signer: TestSigner;

beforeAll(async () => {
  signer = await createSigner();
});

beforeEach(() => {
  resetJwksCache();
});

function options(fetchFn: typeof fetch, overrides: Partial<Parameters<typeof verifyAccessJwt>[1]> = {}) {
  return { teamDomain: TEAM_DOMAIN, aud: AUD, allowedEmails: new Set([OWNER_EMAIL]), now: NOW_MS, fetchFn, ...overrides };
}

async function expectRejected(
  token: string,
  fetchFn: typeof fetch,
  message: RegExp,
  overrides = {},
  errorClass: typeof AuthError | typeof KeyFetchError = AuthError,
) {
  const error = await verifyAccessJwt(token, options(fetchFn, overrides)).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(errorClass);
  expect((error as Error).message).toMatch(message);
}

describe('verifyAccessJwt', () => {
  it('accepts a valid token and returns the email', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    const token = await signer.sign(validClaims());
    await expect(verifyAccessJwt(token, options(fetchFn))).resolves.toEqual({ email: OWNER_EMAIL });
  });

  it('accepts a string audience and matches email case-insensitively', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    const token = await signer.sign(validClaims({ aud: AUD, email: 'Owner@Example.COM' }));
    await expect(verifyAccessJwt(token, options(fetchFn))).resolves.toEqual({ email: OWNER_EMAIL });
  });

  it('caches signing keys between requests', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    const token = await signer.sign(validClaims());
    await verifyAccessJwt(token, options(fetchFn));
    await verifyAccessJwt(token, options(fetchFn));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('passes a timeout signal when fetching keys', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await verifyAccessJwt(await signer.sign(validClaims()), options(fetchFn));
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(String(url)).toBe(CERTS_URL);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('refetches keys when the cache is older than its lifetime', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    const token = await signer.sign(validClaims());
    await verifyAccessJwt(token, options(fetchFn));
    await verifyAccessJwt(token, options(fetchFn, { now: NOW_MS + JWKS_CACHE_MS }));
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('picks up a rotated key that appears after caching', async () => {
    const rotated = await createSigner('key-2');
    const keys: JsonWebKey[] = [signer.publicJwk];
    const fetchFn = certsFetch(keys);
    await verifyAccessJwt(await signer.sign(validClaims()), options(fetchFn));
    keys.push(rotated.publicJwk);
    await expect(verifyAccessJwt(await rotated.sign(validClaims()), options(fetchFn))).resolves.toEqual({ email: OWNER_EMAIL });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('limits refetches caused by unknown key ids', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await verifyAccessJwt(await signer.sign(validClaims()), options(fetchFn));
    const unknown = await signer.sign(validClaims(), { kid: 'unknown-key' });
    for (let i = 0; i < 5; i++) {
      await expect(verifyAccessJwt(unknown, options(fetchFn))).rejects.toThrow(/Unknown signing key/);
    }
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await expect(verifyAccessJwt(unknown, options(fetchFn, { now: NOW_MS + FORCED_REFRESH_MIN_MS }))).rejects.toThrow(
      /Unknown signing key/,
    );
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('shares one key download between concurrent requests', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    const token = await signer.sign(validClaims());
    await Promise.all([1, 2, 3].map(() => verifyAccessJwt(token, options(fetchFn))));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('ignores non-RSA keys in the key set', async () => {
    const fetchFn = certsFetch([{ ...signer.publicJwk, kty: 'oct' }]);
    await expectRejected(await signer.sign(validClaims()), fetchFn, /Unknown signing key/);
  });

  it('rejects bad claims without fetching keys', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await signer.sign(validClaims({ exp: NOW_S - 3600 })), fetchFn, /expired/);
    await expectRejected(await signer.sign(validClaims({ email: 'someone@example.com' })), fetchFn, /not allowed/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rejects a token signed by another key', async () => {
    const other = await createSigner(signer.kid);
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await other.sign(validClaims()), fetchFn, /Invalid token signature/);
  });

  it('rejects a tampered payload', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    const [h, , s] = (await signer.sign(validClaims())).split('.');
    const tampered = `${h}.${jsonToBase64Url(validClaims({ email: 'intruder@example.com' }))}.${s}`;
    await expectRejected(tampered, fetchFn, /Invalid token signature/, { allowedEmails: new Set([OWNER_EMAIL, 'intruder@example.com']) });
  });

  it.each([
    ['none', /Unsupported token algorithm/],
    ['HS256', /Unsupported token algorithm/],
  ])('rejects alg %s', async (alg, message) => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await signer.sign(validClaims(), { alg }), fetchFn, message);
  });

  it('rejects the wrong audience', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await signer.sign(validClaims({ aud: ['other-app'] })), fetchFn, /Wrong token audience/);
  });

  it('rejects the wrong issuer', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await signer.sign(validClaims({ iss: 'https://evil.cloudflareaccess.com' })), fetchFn, /Wrong token issuer/);
  });

  it('rejects an expired token beyond clock skew', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await signer.sign(validClaims({ exp: NOW_S - 61 })), fetchFn, /Token expired/);
  });

  it('allows a token that expired within the clock skew', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    const token = await signer.sign(validClaims({ exp: NOW_S - 30 }));
    await expect(verifyAccessJwt(token, options(fetchFn))).resolves.toEqual({ email: OWNER_EMAIL });
  });

  it('rejects a token with no exp', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await signer.sign(validClaims({ exp: undefined })), fetchFn, /Token expired/);
  });

  it('rejects a token that is not yet valid', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await signer.sign(validClaims({ nbf: NOW_S + 120 })), fetchFn, /not yet valid/);
  });

  it('rejects an email that is not allowed', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await signer.sign(validClaims({ email: 'someone@example.com' })), fetchFn, /Email not allowed/);
  });

  it('rejects a token with no email', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(await signer.sign(validClaims({ email: undefined })), fetchFn, /no email/);
  });

  it.each(['', 'abc', 'a.b', 'a.b.c.d', '..', '!!!.@@@.###'])('rejects malformed token %j', async (token) => {
    const fetchFn = certsFetch([signer.publicJwk]);
    await expectRejected(token, fetchFn, /Malformed token/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('refuses a team domain outside cloudflareaccess.com without fetching', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    const token = await signer.sign(validClaims());
    await expectRejected(token, fetchFn, /team domain/, { teamDomain: 'attacker.example.com' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('fails closed with KeyFetchError when signing keys cannot be fetched', async () => {
    const token = await signer.sign(validClaims());
    const failing = vi.fn<typeof fetch>(async () => new Response('down', { status: 503 }));
    await expectRejected(token, failing, /signing keys request failed/, {}, KeyFetchError);
    const throwing = vi.fn<typeof fetch>(async () => {
      throw new Error('network');
    });
    await expectRejected(token, throwing, /Could not fetch Access signing keys/, {}, KeyFetchError);
    const notJson = vi.fn<typeof fetch>(async () => new Response('<html>', { status: 200 }));
    await expectRejected(token, notJson, /Could not fetch Access signing keys/, {}, KeyFetchError);
  });

  it('fails closed on a malformed keys response', async () => {
    const token = await signer.sign(validClaims());
    const bad = vi.fn<typeof fetch>(async () => new Response('{"nope":1}', { status: 200 }));
    await expectRejected(token, bad, /malformed/, {}, KeyFetchError);
  });

  it('does not cache a failed key download', async () => {
    const token = await signer.sign(validClaims());
    const failing = vi.fn<typeof fetch>(async () => new Response('down', { status: 503 }));
    await expectRejected(token, failing, /request failed/, {}, KeyFetchError);
    const fetchFn = certsFetch([signer.publicJwk]);
    await expect(verifyAccessJwt(token, options(fetchFn))).resolves.toEqual({ email: OWNER_EMAIL });
  });

  it('never puts the token in an error message', async () => {
    const fetchFn = certsFetch([signer.publicJwk]);
    const token = await signer.sign(validClaims({ email: 'someone@example.com' }));
    const error = await verifyAccessJwt(token, options(fetchFn)).catch((e: Error) => e);
    expect(String((error as Error).message)).not.toContain(token);
  });
});
