/** The checks every API request must pass: our own page, signed in, on the allowlist. */
import { ACCESS_JWT_HEADER, AuthError, KeyFetchError, verifyAccessJwt } from './accessAuth';
import type { AccessConfig } from './config';
import { errorResponse } from './http';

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

/** Refuses anything but a POST from our own page. Returns undefined when it passes. */
export function rejectForeignRequest(request: Request, label: string, deps: HandlerDeps): Response | undefined {
  if (request.method !== 'POST') {
    return errorResponse(405, 'Method not allowed', { Allow: 'POST' });
  }
  if (!isSameOrigin(request)) {
    (deps.log ?? console).warn(`${label}: cross-origin request rejected`);
    return errorResponse(403, 'Not allowed');
  }
  return undefined;
}

/** Refuses anyone not signed in and allowed. Returns undefined when they pass. */
export async function rejectStranger(
  request: Request,
  config: AccessConfig,
  label: string,
  deps: HandlerDeps,
): Promise<Response | undefined> {
  const log = deps.log ?? console;
  const accessJwt = request.headers.get(ACCESS_JWT_HEADER);
  if (!accessJwt) return errorResponse(401, 'Sign-in required');

  try {
    await verifyAccessJwt(accessJwt, {
      teamDomain: config.accessTeamDomain,
      aud: config.accessAud,
      allowedEmails: config.allowedEmails,
      now: deps.now,
      fetchFn: deps.fetchFn,
    });
    return undefined;
  } catch (error) {
    if (error instanceof AuthError) {
      log.warn(`${label}: sign-in rejected: ${error.message}`);
      return errorResponse(403, 'Not allowed');
    }
    if (error instanceof KeyFetchError) {
      log.error(`${label}: ${error.message}`);
      return errorResponse(503, 'Sign-in check unavailable');
    }
    throw error;
  }
}
