import { describeHangup, formatDuration, phaseForState } from '../src/web/callStatus';

describe('phaseForState', () => {
  it.each([
    ['new', 'calling'],
    ['trying', 'calling'],
    ['RINGING', 'ringing'],
    ['early', 'ringing'],
    ['active', 'active'],
    ['held', 'active'],
    ['hangup', 'ended'],
    ['destroy', 'ended'],
  ])('maps %s to %s', (state, phase) => {
    expect(phaseForState(state)).toBe(phase);
  });

  it('ignores unknown or missing states', () => {
    expect(phaseForState('something-new')).toBeUndefined();
    expect(phaseForState(undefined)).toBeUndefined();
    expect(phaseForState(3)).toBeUndefined();
  });
});

describe('describeHangup', () => {
  it('explains common causes', () => {
    expect(describeHangup({ cause: 'USER_BUSY', sipCode: 486, sipReason: 'Busy Here' })).toBe('The line is busy.');
    expect(describeHangup({ cause: 'no_answer' })).toBe('No answer.');
    expect(describeHangup({ cause: 'OUTGOING_CALL_BARRED' })).toContain('Telnyx settings');
    expect(describeHangup({ cause: 'NORMAL_CLEARING', sipCode: null, sipReason: null })).toBe('Call ended.');
  });

  it('falls back to a plain message', () => {
    expect(describeHangup({})).toBe('Call ended.');
    expect(describeHangup({ cause: '' })).toBe('Call ended.');
    expect(describeHangup({ cause: 'RECOVERY_ON_TIMER_EXPIRE' })).toBe('Call ended (RECOVERY_ON_TIMER_EXPIRE).');
  });

  it('never passes markup or long text through', () => {
    expect(describeHangup({ cause: '<img src=x onerror=alert(1)>' })).toBe('Call ended (IMGSRCXONERRORALERT1).');
    expect(describeHangup({ cause: 'X'.repeat(100) })).toBe(`Call ended (${'X'.repeat(40)}).`);
    expect(describeHangup({ cause: '<>' })).toBe('Call ended.');
    const reason = '<b>Not allowed</b> D13';
    expect(describeHangup({ cause: 'CALL_REJECTED', sipCode: 403, sipReason: reason })).not.toContain('<b>');
  });

  const noRoute = { cause: 'NORMAL_TEMPORARY_FAILURE', sipCode: 503, sipReason: 'No Routes Found' };

  it('explains why a Singapore caller ID cannot call Singapore', () => {
    const message = describeHangup(noRoute, { from: '+6591234567', to: '+6561234567' });
    expect(message).toContain('Singapore blocks calls');
    expect(message).toContain('(503)');
    expect(message).not.toContain('Try again');
  });

  it.each([
    [{ from: '+6591234567', to: '+81312345678' }],
    [{ from: '+81312345678', to: '+6561234567' }],
    [{ to: '+6561234567' }],
    [{}],
  ])('gives the general no-route message for %o', (numbers) => {
    const message = describeHangup(noRoute, numbers);
    expect(message).toContain('Telnyx has no route');
    expect(message).not.toContain('Singapore');
  });

  it.each([
    ['D13', 403, 'country isn’t allowed'],
    ['D35', 403, 'didn’t accept your caller ID'],
    ['D39', 403, 'daily spend limit'],
    ['D51', 403, 'isn’t verified'],
    ['D60', 403, 'only call verified numbers'],
    ['D61', 486, 'only call verified numbers'],
  ])('explains Telnyx code %s', (code, sipCode, text) => {
    const message = describeHangup({ cause: 'CALL_REJECTED', sipCode, sipReason: `Some reason ${code}` });
    expect(message).toContain(text);
    expect(message).toContain(`(${sipCode} ${code})`);
  });

  it('shows the status for other temporary failures', () => {
    const cause = 'NORMAL_TEMPORARY_FAILURE';
    expect(describeHangup({ cause, sipCode: 503, sipReason: 'Service Unavailable TV1' })).toBe('The call failed at Telnyx. (503)');
    expect(describeHangup({ cause })).toBe('The call failed at Telnyx.');
  });

  it.each([['503'], [200], [503.5], [Number.NaN], [9999]])('ignores the malformed status %s', (sipCode) => {
    expect(describeHangup({ ...noRoute, sipCode })).toBe('The call failed at Telnyx.');
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '0:00'],
    [9.7, '0:09'],
    [65, '1:05'],
    [3600, '1:00:00'],
    [3725, '1:02:05'],
    [-5, '0:00'],
  ])('formats %d seconds as %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});
