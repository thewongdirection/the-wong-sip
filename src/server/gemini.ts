/**
 * Gets short-lived Gemini tokens for live translation.
 *
 * Each token opens one session, only for the languages asked for. The browser
 * never sees the Gemini API key.
 */
import { buildSessionSetup, type LanguagePair } from '../shared/translation';

export const GEMINI_TOKEN_URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
const REQUEST_TIMEOUT_MS = 10_000;
/** How long the token can be used to start its session. */
const START_WITHIN_MS = 60_000;
/** Just over the 60-minute limit on both calls and Gemini sessions. */
const VALID_FOR_MS = 65 * 60_000;
const TOKEN_PATTERN = /^auth_tokens\/[A-Za-z0-9._~-]+$/;

export class GeminiError extends Error {
  override name = 'GeminiError';
}

export interface TranslationTokenOptions {
  apiKey: string;
  languages: LanguagePair;
  now?: number;
  fetchFn?: typeof fetch;
}

/** Error messages never include the API key or Gemini's response body. */
export async function mintTranslationToken(options: TranslationTokenOptions): Promise<string> {
  const { apiKey, languages, now = Date.now(), fetchFn = fetch } = options;
  let response: Response;
  try {
    response = await fetchFn(GEMINI_TOKEN_URL, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uses: 1,
        newSessionExpireTime: new Date(now + START_WITHIN_MS).toISOString(),
        expireTime: new Date(now + VALID_FOR_MS).toISOString(),
        bidiGenerateContentSetup: buildSessionSetup(languages),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new GeminiError('Could not reach Gemini');
  }
  if (!response.ok) throw new GeminiError(`Gemini token request failed (${response.status})`);

  const body: unknown = await response.json().catch(() => null);
  const name = (body as { name?: unknown } | null)?.name;
  if (typeof name !== 'string' || !TOKEN_PATTERN.test(name)) {
    throw new GeminiError('Gemini returned a token in an unexpected format');
  }
  return name;
}
