/**
 * POST /api/token
 *
 * Returns a short-lived Telnyx WebRTC login token to the signed-in owner.
 * Responses carry only generic error messages; details go to the server log,
 * which never receives the API key, the Access JWT or the Telnyx token.
 */
import { readConfig, type Env } from './config';
import { rejectForeignRequest, rejectStranger, type HandlerDeps } from './guard';
import { errorResponse, jsonResponse } from './http';
import { mintLoginToken, TelnyxError } from './telnyx';

export type { Env } from './config';

const LABEL = 'token';

export async function handleTokenRequest(request: Request, env: Env, deps: HandlerDeps = {}): Promise<Response> {
  const log = deps.log ?? console;
  const foreign = rejectForeignRequest(request, LABEL, deps);
  if (foreign) return foreign;

  const configResult = readConfig(env);
  if (!configResult.ok) {
    log.error(`token: missing or invalid configuration: ${configResult.missing.join(', ')}`);
    return errorResponse(500, 'Server is not configured');
  }
  const { config } = configResult;

  const stranger = await rejectStranger(request, config, LABEL, deps);
  if (stranger) return stranger;

  try {
    const token = await mintLoginToken({
      apiKey: config.telnyxApiKey,
      credentialId: config.telnyxCredentialId,
      fetchFn: deps.fetchFn,
    });
    return jsonResponse(config.callerNumber ? { token, callerNumber: config.callerNumber } : { token });
  } catch (error) {
    if (error instanceof TelnyxError) {
      log.error(`token: ${error.message}`);
      return errorResponse(502, 'Could not get a calling token');
    }
    throw error;
  }
}
