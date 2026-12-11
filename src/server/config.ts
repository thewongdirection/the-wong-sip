/**
 * Server-side configuration for the token function.
 *
 * All values come from Cloudflare Pages environment variables / secrets.
 * Nothing here is ever sent to the browser.
 */
import { normalizePhoneNumber } from '../shared/e164';
import { TEAM_DOMAIN_PATTERN } from './accessAuth';

export interface Env {
  TELNYX_API_KEY?: string;
  TELNYX_CREDENTIAL_ID?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  ALLOWED_EMAILS?: string;
  /** Optional caller ID for outbound calls, in +E.164 form (spaces and dashes allowed). */
  TELNYX_CALLER_NUMBER?: string;
}

export interface Config {
  telnyxApiKey: string;
  telnyxCredentialId: string;
  accessTeamDomain: string;
  accessAud: string;
  allowedEmails: ReadonlySet<string>;
  callerNumber?: string;
}

export type ConfigResult =
  | { ok: true; config: Config }
  | { ok: false; missing: string[] };

/** Accepts `team.cloudflareaccess.com`, with or without `https://` and a trailing slash. */
export function normalizeTeamDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/+$/, '');
}

/** Parses a comma-separated list of emails into a lower-cased set. */
export function parseEmailList(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email.length > 0),
  );
}

/**
 * Reads and validates configuration. Returns the names of missing or
 * invalid variables (never their values) so they can be logged safely.
 */
export function readConfig(env: Env): ConfigResult {
  const missing: string[] = [];
  const required = (name: keyof Env): string => {
    const value = env[name]?.trim() ?? '';
    if (value === '') missing.push(name);
    return value;
  };

  const telnyxApiKey = required('TELNYX_API_KEY');
  const telnyxCredentialId = required('TELNYX_CREDENTIAL_ID');
  const accessTeamDomain = normalizeTeamDomain(required('CF_ACCESS_TEAM_DOMAIN'));
  if (accessTeamDomain !== '' && !TEAM_DOMAIN_PATTERN.test(accessTeamDomain)) {
    missing.push('CF_ACCESS_TEAM_DOMAIN (not a *.cloudflareaccess.com domain)');
  }
  const accessAud = required('CF_ACCESS_AUD');
  const allowedEmails = parseEmailList(env.ALLOWED_EMAILS);
  if (allowedEmails.size === 0) missing.push('ALLOWED_EMAILS');

  // Optional, but a value that isn't a valid number stops the function, so a
  // typo doesn't silently send calls with no or the wrong caller ID.
  let callerNumber: string | undefined;
  const rawCaller = env.TELNYX_CALLER_NUMBER?.trim() ?? '';
  if (rawCaller !== '') {
    const parsed = normalizePhoneNumber(rawCaller);
    if (parsed.ok) callerNumber = parsed.e164;
    else missing.push('TELNYX_CALLER_NUMBER (not in +E.164 form)');
  }

  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    config: { telnyxApiKey, telnyxCredentialId, accessTeamDomain, accessAud, allowedEmails, callerNumber },
  };
}
