/**
 * Mints short-lived login tokens for the Telnyx WebRTC SDK.
 *
 * The browser never sees the Telnyx API key: it asks our token function,
 * which calls Telnyx with the key and returns only the login token.
 */

export const TELNYX_API_BASE = 'https://api.telnyx.com/v2';
const REQUEST_TIMEOUT_MS = 10_000;
const CREDENTIAL_ID_PATTERN = /^[A-Za-z0-9-]{1,128}$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export class TelnyxError extends Error {
  override name = 'TelnyxError';
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export interface MintOptions {
  apiKey: string;
  credentialId: string;
  fetchFn?: typeof fetch;
}

/**
 * Asks Telnyx for a login token for one telephony credential.
 * Error messages never include the API key or Telnyx's response body.
 */
export async function mintLoginToken({ apiKey, credentialId, fetchFn = fetch }: MintOptions): Promise<string> {
  if (!CREDENTIAL_ID_PATTERN.test(credentialId)) {
    throw new TelnyxError('Telnyx credential id has an invalid format');
  }

  const url = `${TELNYX_API_BASE}/telephony_credentials/${encodeURIComponent(credentialId)}/token`;
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new TelnyxError('Could not reach Telnyx');
  }

  if (!response.ok) {
    throw new TelnyxError(`Telnyx token request failed (${response.status})`, response.status);
  }

  let token: string;
  try {
    token = (await response.text()).trim();
  } catch {
    throw new TelnyxError('Telnyx response could not be read');
  }
  if (!JWT_PATTERN.test(token)) {
    throw new TelnyxError('Telnyx returned a token in an unexpected format');
  }
  return token;
}
