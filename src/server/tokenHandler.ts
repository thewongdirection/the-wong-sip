/**
 * POST /api/token
 *
 * Returns a short-lived Telnyx WebRTC login token to the signed-in owner.
 * Responses carry only generic error messages; details go to the server log,
 * which never receives the API key, the Access JWT or the Telnyx token.
 */
import { ACCESS_JWT_HEADER, AuthError, KeyFetchError, verifyAccessJwt } from './accessAuth';
import { readConfig, type Env } from './config';
import { errorResponse, jsonResponse } from './http';
import { mintLoginToken, TelnyxError } from './telnyx';

export type { Env } from './config';

export interface HandlerDeps {
  fetchFn?: typeof fetch;
  now?: number;
  log?: Pick<Console, 'warn' | 'error'>;
}

/**
 * Accepts only requests sent by our own page. Modern browsers send these
 * headers on cross-site requests, so a third-party page can't trigger token
 * minting with the owner's Access cookie.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== new URL(request.url).origin) return false;
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite !== null && fetchSite !== 'same-origin') return false;
  return true;
}

export async function handleTokenRequest(request: Request, env: Env, deps: HandlerDeps = {}): Promise<Response> {
  const log = deps.log ?? console;

  if (request.method !== 'POST') {
    return errorResponse(405, 'Method not allowed', { Allow: 'POST' });
  }

  if (!isSameOrigin(request)) {
    log.warn('token: cross-origin request rejected');
    return errorResponse(403, 'Not allowed');
  }

  const configResult = readConfig(env);
  if (!configResult.ok) {
    log.error(`token: missing or invalid configuration: ${configResult.missing.join(', ')}`);
    return errorResponse(500, 'Server is not configured');
  }
  const { config } = configResult;

  const accessJwt = request.headers.get(ACCESS_JWT_HEADER);
  if (!accessJwt) {
    return errorResponse(401, 'Sign-in required');
  }

  try {
    await verifyAccessJwt(accessJwt, {
      teamDomain: config.accessTeamDomain,
      aud: config.accessAud,
      allowedEmails: config.allowedEmails,
      now: deps.now,
      fetchFn: deps.fetchFn,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      log.warn(`token: sign-in rejected: ${error.message}`);
      return errorResponse(403, 'Not allowed');
    }
    if (error instanceof KeyFetchError) {
      log.error(`token: ${error.message}`);
      return errorResponse(503, 'Sign-in check unavailable');
    }
    throw error;
  }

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
