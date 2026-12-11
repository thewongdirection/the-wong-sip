import { mintLoginToken, TELNYX_API_BASE, TelnyxError } from '../src/server/telnyx';
import { API_KEY, CREDENTIAL_ID, LOGIN_TOKEN } from './helpers';

describe('mintLoginToken', () => {
  it('posts to the credential token endpoint with the API key and returns the token', async () => {
    const fetchFn = vi.fn(async () => new Response(`${LOGIN_TOKEN}\n`, { status: 201 }));
    await expect(mintLoginToken({ apiKey: API_KEY, credentialId: CREDENTIAL_ID, fetchFn })).resolves.toBe(LOGIN_TOKEN);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${TELNYX_API_BASE}/telephony_credentials/${CREDENTIAL_ID}/token`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${API_KEY}`);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(['', '../secrets', 'id/with/slash', 'id?x=1', 'a'.repeat(129)])(
    'rejects credential id %j before calling Telnyx',
    async (credentialId) => {
      const fetchFn = vi.fn();
      await expect(mintLoginToken({ apiKey: API_KEY, credentialId, fetchFn })).rejects.toBeInstanceOf(TelnyxError);
      expect(fetchFn).not.toHaveBeenCalled();
    },
  );

  it('reports the status on a failed request without leaking the key or body', async () => {
    const fetchFn = vi.fn(async () => new Response(`bad key ${API_KEY}`, { status: 401 }));
    const error = (await mintLoginToken({ apiKey: API_KEY, credentialId: CREDENTIAL_ID, fetchFn }).catch((e) => e)) as TelnyxError;
    expect(error).toBeInstanceOf(TelnyxError);
    expect(error.status).toBe(401);
    expect(error.message).not.toContain(API_KEY);
    expect(error.message).not.toContain('bad key');
  });

  it('wraps network failures', async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError(`fetch failed for ${API_KEY}`);
    });
    const error = (await mintLoginToken({ apiKey: API_KEY, credentialId: CREDENTIAL_ID, fetchFn }).catch((e) => e)) as TelnyxError;
    expect(error).toBeInstanceOf(TelnyxError);
    expect(error.message).toBe('Could not reach Telnyx');
  });

  it.each(['', 'not a token', '{"data":{}}', 'a.b'])('rejects an unexpected response body %j', async (body) => {
    const fetchFn = vi.fn(async () => new Response(body, { status: 200 }));
    await expect(mintLoginToken({ apiKey: API_KEY, credentialId: CREDENTIAL_ID, fetchFn })).rejects.toThrow(/unexpected format/);
  });

  it('wraps a response body that fails to read', async () => {
    const response = new Response(null, { status: 201 });
    vi.spyOn(response, 'text').mockRejectedValue(new TypeError('stream error'));
    const fetchFn = vi.fn(async () => response);
    const error = (await mintLoginToken({ apiKey: API_KEY, credentialId: CREDENTIAL_ID, fetchFn }).catch((e) => e)) as TelnyxError;
    expect(error).toBeInstanceOf(TelnyxError);
    expect(error.message).toBe('Telnyx response could not be read');
  });
});
