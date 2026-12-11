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
  NORMAL_TEMPORARY_FAILURE: 'The call failed. Try again.',
  OUTGOING_CALL_BARRED: 'Calls to this country aren’t allowed in your Telnyx settings.',
  INCOMPATIBLE_DESTINATION: 'The number can’t take this call.',
};

/** A short message for why a call ended. Never includes anything but the cause code. */
export function describeHangup(cause: unknown): string {
  if (typeof cause !== 'string' || cause === '') return 'Call ended.';
  const known = CAUSES[cause.toUpperCase()];
  if (known) return known;
  const code = cause.toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 40);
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
