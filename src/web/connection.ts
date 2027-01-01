/** Fetches tokens from this site's API and explains failures in plain words. */
import { isE164 } from '../shared/e164';
import type { LanguagePair } from '../shared/translation';

export type TokenResult =
  | { ok: true; token: string; callerNumber?: string }
  | { ok: false; message: string };

const SIGNED_OUT = 'Not signed in. Reload the page to sign in again.';
const UNREACHABLE = 'Could not reach the server. Check your connection.';

const STATUS_MESSAGES: Record<number, string> = {
  401: SIGNED_OUT,
  403: 'This account is not allowed to make calls.',
  500: 'The server is missing its settings.',
  502: 'Telnyx did not issue a calling token. Check the credential in the Telnyx portal.',
  503: 'The sign-in check is unavailable right now. Try again in a minute.',
};

export function describeTokenResponse(status: number, body: unknown): TokenResult {
  if (status === 200) {
    const { token, callerNumber } = (body ?? {}) as { token?: unknown; callerNumber?: unknown };
    if (typeof token !== 'string' || token.length === 0) {
      return { ok: false, message: 'The server replied without a calling token.' };
    }
    return typeof callerNumber === 'string' && isE164(callerNumber)
      ? { ok: true, token, callerNumber }
      : { ok: true, token };
  }
  return { ok: false, message: STATUS_MESSAGES[status] ?? `Unexpected reply from the server (${status}).` };
}

export async function requestToken(fetchFn: typeof fetch = fetch): Promise<TokenResult> {
  const reply = await post('/api/token', undefined, fetchFn);
  if (reply === 'signed-out') return { ok: false, message: SIGNED_OUT };
  if (reply === 'unreachable') return { ok: false, message: UNREACHABLE };
  return describeTokenResponse(reply.status, reply.body);
}

export type TranslationTokenResult =
  | { ok: true; token: string }
  /** `retry` is true for problems that may clear up by themselves. */
  | { ok: false; message: string; retry: boolean };

const TRANSLATION_MESSAGES: Record<number, string> = {
  401: SIGNED_OUT,
  403: 'This account is not allowed to translate calls.',
  500: 'The server is missing its settings.',
  501: 'Translation isn’t set up. Add GEMINI_API_KEY to the site’s settings.',
  502: 'Gemini did not start the translation. Check the Gemini API key.',
  503: 'The sign-in check is unavailable right now.',
};
const TEMPORARY = new Set([502, 503]);

export async function requestTranslationToken(
  languages: LanguagePair,
  fetchFn: typeof fetch = fetch,
): Promise<TranslationTokenResult> {
  const reply = await post('/api/translation-token', languages, fetchFn);
  if (reply === 'signed-out') return { ok: false, message: SIGNED_OUT, retry: false };
  if (reply === 'unreachable') return { ok: false, message: UNREACHABLE, retry: true };
  const { status, body } = reply;
  const token = (body as { token?: unknown } | null)?.token;
  if (status === 200 && typeof token === 'string' && token !== '') return { ok: true, token };
  const message = TRANSLATION_MESSAGES[status] ?? `Unexpected reply from the server (${status}).`;
  return { ok: false, message, retry: TEMPORARY.has(status) };
}

type Reply = { status: number; body: unknown } | 'signed-out' | 'unreachable';

async function post(path: string, body: object | undefined, fetchFn: typeof fetch): Promise<Reply> {
  try {
    // An expired Access session answers with a redirect to the sign-in page;
    // 'manual' surfaces it as an opaque redirect instead of following it.
    const response = await fetchFn(path, {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'manual',
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    if (response.type === 'opaqueredirect') return 'signed-out';
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch {
    return 'unreachable';
  }
}
