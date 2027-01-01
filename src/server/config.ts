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
  /** Optional. Turns on live translation. */
  GEMINI_API_KEY?: string;
}

/** What it takes to check who is asking. */
export interface AccessConfig {
  accessTeamDomain: string;
  accessAud: string;
  allowedEmails: ReadonlySet<string>;
}

export interface Config extends AccessConfig {
  telnyxApiKey: string;
  telnyxCredentialId: string;
  callerNumber?: string;
}

export type ConfigResult<T = Config> =
  | { ok: true; config: T }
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

/** Reads a required variable, noting its name if it is missing. */
function required(env: Env, name: keyof Env, missing: string[]): string {
  const value = env[name]?.trim() ?? '';
  if (value === '') missing.push(name);
  return value;
}

function collectAccessConfig(env: Env, missing: string[]): AccessConfig {
  const accessTeamDomain = normalizeTeamDomain(required(env, 'CF_ACCESS_TEAM_DOMAIN', missing));
  if (accessTeamDomain !== '' && !TEAM_DOMAIN_PATTERN.test(accessTeamDomain)) {
    missing.push('CF_ACCESS_TEAM_DOMAIN (not a *.cloudflareaccess.com domain)');
  }
  const accessAud = required(env, 'CF_ACCESS_AUD', missing);
  const allowedEmails = parseEmailList(env.ALLOWED_EMAILS);
  if (allowedEmails.size === 0) missing.push('ALLOWED_EMAILS');
  return { accessTeamDomain, accessAud, allowedEmails };
}

/** Reads only the sign-in settings. Reports problems the same way as readConfig. */
export function readAccessConfig(env: Env): ConfigResult<AccessConfig> {
  const missing: string[] = [];
  const config = collectAccessConfig(env, missing);
  return missing.length > 0 ? { ok: false, missing } : { ok: true, config };
}

/**
 * Reads and validates configuration. Returns the names of missing or
 * invalid variables (never their values) so they can be logged safely.
 */
export function readConfig(env: Env): ConfigResult {
  const missing: string[] = [];
  const telnyxApiKey = required(env, 'TELNYX_API_KEY', missing);
  const telnyxCredentialId = required(env, 'TELNYX_CREDENTIAL_ID', missing);
  const access = collectAccessConfig(env, missing);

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
    config: { ...access, telnyxApiKey, telnyxCredentialId, callerNumber },
  };
}
