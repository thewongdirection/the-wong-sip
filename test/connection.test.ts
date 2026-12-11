import { describeTokenResponse, requestToken } from '../src/web/connection';

const message = (result: ReturnType<typeof describeTokenResponse>) => (result.ok ? '' : result.message);

describe('describeTokenResponse', () => {
  it('reports success only when a token is present', () => {
    expect(describeTokenResponse(200, { token: 'x.y.z' })).toEqual({ ok: true, token: 'x.y.z' });
    expect(describeTokenResponse(200, {}).ok).toBe(false);
    expect(describeTokenResponse(200, { token: '' }).ok).toBe(false);
    expect(describeTokenResponse(200, null).ok).toBe(false);
  });

  it('keeps a caller number only when it is in E.164 form', () => {
    expect(describeTokenResponse(200, { token: 't', callerNumber: '+6531234567' })).toEqual({
      ok: true,
      token: 't',
      callerNumber: '+6531234567',
    });
    expect(describeTokenResponse(200, { token: 't', callerNumber: '6531234567' })).toEqual({ ok: true, token: 't' });
    expect(describeTokenResponse(200, { token: 't', callerNumber: 42 })).toEqual({ ok: true, token: 't' });
  });

  it.each([401, 403, 500, 502, 503, 418])('gives a readable message for %i', (status) => {
    const result = describeTokenResponse(status, { error: 'x' });
    expect(result.ok).toBe(false);
    expect(message(result).length).toBeGreaterThan(0);
  });

  it('never echoes the server body in the message', () => {
    expect(message(describeTokenResponse(502, { error: 'secret.token.value' }))).not.toContain('secret');
  });
});

describe('requestToken', () => {
  it('posts to /api/token and returns the token', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ token: 'a.b.c' }), { status: 200 }));
    await expect(requestToken(fetchFn)).resolves.toEqual({ ok: true, token: 'a.b.c' });
    expect(fetchFn).toHaveBeenCalledWith('/api/token', { method: 'POST', credentials: 'same-origin', redirect: 'manual' });
  });

  it('treats a redirect to the sign-in page as signed out', async () => {
    const redirected = Response.error();
    Object.defineProperty(redirected, 'type', { value: 'opaqueredirect' });
    const result = await requestToken(vi.fn(async () => redirected));
    expect(result).toEqual(describeTokenResponse(401, null));
  });

  it('handles network errors and non-JSON bodies', async () => {
    await expect(requestToken(vi.fn(async () => { throw new Error('offline'); }))).resolves.toMatchObject({ ok: false });
    await expect(requestToken(vi.fn(async () => new Response('<html>', { status: 502 })))).resolves.toMatchObject({ ok: false });
  });
});
