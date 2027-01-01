import { ACCESS_JWT_HEADER, resetJwksCache } from '../src/server/accessAuth';
import type { Env } from '../src/server/config';
import { GEMINI_TOKEN_URL } from '../src/server/gemini';
import { handleTranslationTokenRequest } from '../src/server/translationHandler';
import { AUD, CERTS_URL, createSigner, NOW_MS, OWNER_EMAIL, TEAM_DOMAIN, validClaims, type TestSigner } from './helpers';

const URL_UNDER_TEST = 'https://the-wong-sip.pages.dev/api/translation-token';
const GEMINI_KEY = 'fake-gemini-key';
const GEMINI_TOKEN = 'auth_tokens/fake-token';
/** No Telnyx settings: translation doesn't need them. */
const ENV: Env = {
  CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
  CF_ACCESS_AUD: AUD,
  ALLOWED_EMAILS: OWNER_EMAIL,
  GEMINI_API_KEY: ` ${GEMINI_KEY} `,
};
const LANGUAGES = { source: 'en', target: 'ja' };

let signer: TestSigner;
beforeAll(async () => {
  signer = await createSigner();
});
beforeEach(() => resetJwksCache());

function setup(gemini: () => Response = () => Response.json({ name: GEMINI_TOKEN })) {
  const fetchFn = vi.fn<typeof fetch>(async (input) =>
    String(input) === CERTS_URL ? Response.json({ keys: [signer.publicJwk] }) : gemini(),
  );
  const log = { warn: vi.fn(), error: vi.fn() };
  const geminiCalls = () => fetchFn.mock.calls.filter(([url]) => String(url) === GEMINI_TOKEN_URL);
  return { fetchFn, log, geminiCalls, deps: { fetchFn, log, now: NOW_MS } };
}

async function request(body: unknown = LANGUAGES, claims = validClaims(), headers: Record<string, string> = {}) {
  return new Request(URL_UNDER_TEST, {
    method: 'POST',
    headers: { [ACCESS_JWT_HEADER]: await signer.sign(claims), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('handleTranslationTokenRequest', () => {
  it('returns a single-use token locked to the chosen languages', async () => {
    const { deps, geminiCalls } = setup();
    const response = await handleTranslationTokenRequest(await request(), ENV, deps);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ token: GEMINI_TOKEN });

    const init = geminiCalls()[0]![1]!;
    expect(new Headers(init.headers).get('x-goog-api-key')).toBe(GEMINI_KEY);
    const sent = JSON.parse(String(init.body));
    expect(sent.uses).toBe(1);
    expect(Date.parse(sent.newSessionExpireTime) - NOW_MS).toBe(60_000);
    expect(Date.parse(sent.expireTime) - NOW_MS).toBe(65 * 60_000);
    expect(sent.bidiGenerateContentSetup.generationConfig.translationConfig.targetLanguageCode).toBe('ja');
  });

  it('refuses anyone who is not signed in and allowed, before calling Gemini', async () => {
    const { deps, geminiCalls } = setup();
    const unsigned = new Request(URL_UNDER_TEST, { method: 'POST', body: JSON.stringify(LANGUAGES) });
    expect((await handleTranslationTokenRequest(unsigned, ENV, deps)).status).toBe(401);
    const stranger = await request(LANGUAGES, validClaims({ email: 'someone@example.com' }));
    expect((await handleTranslationTokenRequest(stranger, ENV, deps)).status).toBe(403);
    const foreign = await request(LANGUAGES, validClaims(), { Origin: 'https://evil.example.com' });
    expect((await handleTranslationTokenRequest(foreign, ENV, deps)).status).toBe(403);
    expect((await handleTranslationTokenRequest(new Request(URL_UNDER_TEST), ENV, deps)).status).toBe(405);
    expect(geminiCalls()).toHaveLength(0);
  });

  it('says when translation is not set up, and when sign-in settings are missing', async () => {
    const { deps } = setup();
    expect((await handleTranslationTokenRequest(await request(), { ...ENV, GEMINI_API_KEY: '' }, deps)).status).toBe(501);
    expect((await handleTranslationTokenRequest(await request(), { GEMINI_API_KEY: GEMINI_KEY }, deps)).status).toBe(500);
  });

  it.each([['not json'], [{ source: 'en', target: 'nope' }]])('rejects the body %j', async (body) => {
    const { deps, geminiCalls } = setup();
    expect((await handleTranslationTokenRequest(await request(body), ENV, deps)).status).toBe(400);
    expect(geminiCalls()).toHaveLength(0);
  });

  it.each([
    ['refuses', () => new Response(`bad key ${GEMINI_KEY}`, { status: 400 })],
    ['answers oddly', () => Response.json({ name: 'https://evil.example.com' })],
    ['answers without JSON', () => new Response('<html>')],
  ])('returns a generic 502 when Gemini %s, without leaking the key', async (_label, gemini) => {
    const { deps, log } = setup(gemini);
    const response = await handleTranslationTokenRequest(await request(), ENV, deps);
    expect(response.status).toBe(502);
    const seen = (await response.text()) + JSON.stringify(log.error.mock.calls);
    expect(seen).not.toContain(GEMINI_KEY);
  });
});
