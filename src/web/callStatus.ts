/** Maps Telnyx call states and hang-up causes to what the page shows. */

export type CallPhase = 'calling' | 'ringing' | 'active' | 'ended';

const PHASES: Record<string, CallPhase> = {
  new: 'calling',
  requesting: 'calling',
  trying: 'calling',
  recovering: 'calling',
  answering: 'calling',
  ringing: 'ringing',
  early: 'ringing',
  active: 'active',
  held: 'active',
  hangup: 'ended',
  destroy: 'ended',
  purge: 'ended',
};

/** Returns the phase for a Telnyx call state, or undefined for states we don't know. */
export function phaseForState(state: unknown): CallPhase | undefined {
  return typeof state === 'string' ? PHASES[state.toLowerCase()] : undefined;
}

const CAUSES: Record<string, string> = {
  NORMAL_CLEARING: 'Call ended.',
  ORIGINATOR_CANCEL: 'Call cancelled.',
  USER_BUSY: 'The line is busy.',
  NO_ANSWER: 'No answer.',
  NO_USER_RESPONSE: 'No answer.',
  CALL_REJECTED: 'The call was rejected.',
  UNALLOCATED_NUMBER: 'That number doesn’t exist.',
  INVALID_NUMBER_FORMAT: 'That number isn’t in a valid format.',
  DESTINATION_OUT_OF_ORDER: 'The number can’t be reached right now.',
  OUTGOING_CALL_BARRED: 'Calls to this country aren’t allowed in your Telnyx settings.',
  INCOMPATIBLE_DESTINATION: 'The number can’t take this call.',
};

/** What Telnyx reports when a call ends. Untrusted: any field may be missing or malformed. */
export interface HangupInfo {
  cause?: unknown;
  /** SIP status, e.g. 503. */
  sipCode?: unknown;
  /** SIP reason text. Telnyx usually ends it with its own code, e.g. "... D13". */
  sipReason?: unknown;
}

/** The two ends of a call, in +E.164 form. */
export interface CallNumbers {
  from?: string;
  to?: string;
}

/**
 * Telnyx's own error codes, for problems the user can act on.
 * See https://support.telnyx.com/en/articles/4409457-telnyx-sip-response-codes
 */
const TELNYX_CODES: Record<string, string> = {
  D13: 'This country isn’t allowed in your Telnyx outbound voice profile.',
  D35: 'Telnyx didn’t accept your caller ID number.',
  D39: 'You’ve reached your Telnyx daily spend limit for international calls.',
  D51: 'Your caller ID number isn’t verified with Telnyx.',
  D60: 'Your Telnyx account can only call verified numbers. Trial accounts have this limit.',
  D61: 'Your Telnyx account can only call verified numbers. Trial accounts have this limit.',
};
const TELNYX_CODE = /\b[A-Z]{1,2}\d{1,2}\b/g;

const NO_ROUTE = /no routes? found/i;
const SINGAPORE = '+65';

/** Explains why Telnyx had no way to connect the call. */
function describeNoRoute({ from, to }: CallNumbers): string {
  if (from?.startsWith(SINGAPORE) && to?.startsWith(SINGAPORE)) {
    return 'Telnyx couldn’t connect this call. Singapore blocks calls from overseas services that show a +65 caller ID, so call Singapore numbers from your mobile instead.';
  }
  return 'Telnyx has no route for this call. It may not accept your caller ID for this country, or may not reach this number.';
}

function sipFailureCode(sipCode: unknown): number | undefined {
  return typeof sipCode === 'number' && Number.isInteger(sipCode) && sipCode >= 400 && sipCode <= 699
    ? sipCode
    : undefined;
}

/** Explains failures where Telnyx's SIP reason says more than the hang-up cause. */
function describeSipFailure(info: HangupInfo, numbers: CallNumbers): string | undefined {
  const status = sipFailureCode(info.sipCode);
  if (status === undefined || typeof info.sipReason !== 'string') return undefined;
  for (const code of info.sipReason.match(TELNYX_CODE) ?? []) {
    const text = TELNYX_CODES[code];
    if (text) return `${text} (${status} ${code})`;
  }
  return NO_ROUTE.test(info.sipReason) ? `${describeNoRoute(numbers)} (${status})` : undefined;
}

/** A short message for why a call ended. Never shows Telnyx's own text, only codes. */
export function describeHangup(info: HangupInfo, numbers: CallNumbers = {}): string {
  const explained = describeSipFailure(info, numbers);
  if (explained) return explained;

  const cause = typeof info.cause === 'string' ? info.cause.toUpperCase() : '';
  if (cause === 'NORMAL_TEMPORARY_FAILURE') {
    const status = sipFailureCode(info.sipCode);
    return status === undefined ? 'The call failed at Telnyx.' : `The call failed at Telnyx. (${status})`;
  }
  const known = CAUSES[cause];
  if (known) return known;
  const code = cause.replace(/[^A-Z0-9_]/g, '').slice(0, 40);
  return code ? `Call ended (${code}).` : 'Call ended.';
}

/** Formats seconds as m:ss, or h:mm:ss past an hour. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
