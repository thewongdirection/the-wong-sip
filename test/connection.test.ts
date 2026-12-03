import { checkConnection, describeTokenResponse } from '../src/web/connection';

describe('describeTokenResponse', () => {
  it('reports success only when a token is present', () => {
    expect(describeTokenResponse(200, { token: 'x.y.z' }).ok).toBe(true);
    expect(describeTokenResponse(200, {}).ok).toBe(false);
    expect(describeTokenResponse(200, null).ok).toBe(false);
  });

  it.each([401, 403, 500, 502, 503, 418])('gives a readable message for %i', (status) => {
    const result = describeTokenResponse(status, { error: 'x' });
    expect(result.ok).toBe(false);
    expect(result.message.length).toBeGreaterThan(0);
  });

  it('never echoes the token in the message', () => {
    expect(describeTokenResponse(200, { token: 'secret.token.value' }).message).not.toContain('secret');
  });
});

describe('checkConnection', () => {
  it('posts to /api/token', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ token: 'a.b.c' }), { status: 200 }));
    await expect(checkConnection(fetchFn)).resolves.toMatchObject({ ok: true });
    expect(fetchFn).toHaveBeenCalledWith('/api/token', { method: 'POST', credentials: 'same-origin', redirect: 'manual' });
  });

  it('treats a redirect to the sign-in page as signed out', async () => {
    const redirected = Response.error();
    Object.defineProperty(redirected, 'type', { value: 'opaqueredirect' });
    const result = await checkConnection(vi.fn(async () => redirected));
    expect(result).toEqual({ ok: false, message: describeTokenResponse(401, null).message });
  });

  it('handles network errors and non-JSON bodies', async () => {
    await expect(checkConnection(vi.fn(async () => { throw new Error('offline'); }))).resolves.toMatchObject({ ok: false });
    await expect(checkConnection(vi.fn(async () => new Response('<html>', { status: 502 })))).resolves.toMatchObject({ ok: false });
  });
});
