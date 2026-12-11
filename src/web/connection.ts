/** Fetches a calling token from /api/token and explains failures in plain words. */
import { isE164 } from '../shared/e164';

export type TokenResult =
  | { ok: true; token: string; callerNumber?: string }
  | { ok: false; message: string };

const SIGNED_OUT = 'Not signed in. Reload the page to sign in again.';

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
  try {
    // An expired Access session answers with a redirect to the sign-in page;
    // 'manual' surfaces it as an opaque redirect instead of following it.
    const response = await fetchFn('/api/token', { method: 'POST', credentials: 'same-origin', redirect: 'manual' });
    if (response.type === 'opaqueredirect') return { ok: false, message: SIGNED_OUT };
    const body: unknown = await response.json().catch(() => null);
    return describeTokenResponse(response.status, body);
  } catch {
    return { ok: false, message: 'Could not reach the server. Check your connection.' };
  }
}
