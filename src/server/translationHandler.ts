/**
 * POST /api/translation-token   { "source": "auto" | code, "target": code }
 *
 * Returns a short-lived Gemini token for translating one side of a call, after
 * the same checks as /api/token. Logs never contain the key or the token.
 */
import { parseLanguagePair } from '../shared/translation';
import { readAccessConfig, type Env } from './config';
import { GeminiError, mintTranslationToken } from './gemini';
import { rejectForeignRequest, rejectStranger, type HandlerDeps } from './guard';
import { errorResponse, jsonResponse } from './http';

const LABEL = 'translation-token';

export async function handleTranslationTokenRequest(request: Request, env: Env, deps: HandlerDeps = {}): Promise<Response> {
  const log = deps.log ?? console;
  const foreign = rejectForeignRequest(request, LABEL, deps);
  if (foreign) return foreign;

  const configResult = readAccessConfig(env);
  if (!configResult.ok) {
    log.error(`${LABEL}: missing or invalid configuration: ${configResult.missing.join(', ')}`);
    return errorResponse(500, 'Server is not configured');
  }
  const stranger = await rejectStranger(request, configResult.config, LABEL, deps);
  if (stranger) return stranger;

  // Optional: calls work without it.
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return errorResponse(501, 'Translation is not set up');

  const languages = parseLanguagePair(await request.json().catch(() => null));
  if (!languages) return errorResponse(400, 'Unknown language');

  try {
    const token = await mintTranslationToken({ apiKey, languages, now: deps.now, fetchFn: deps.fetchFn });
    return jsonResponse({ token });
  } catch (error) {
    if (error instanceof GeminiError) {
      log.error(`${LABEL}: ${error.message}`);
      return errorResponse(502, 'Could not get a translation token');
    }
    throw error;
  }
}
