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
    expect(describeHangup('USER_BUSY')).toBe('The line is busy.');
    expect(describeHangup('no_answer')).toBe('No answer.');
    expect(describeHangup('OUTGOING_CALL_BARRED')).toContain('Telnyx settings');
  });

  it('falls back to a plain message', () => {
    expect(describeHangup(undefined)).toBe('Call ended.');
    expect(describeHangup('')).toBe('Call ended.');
    expect(describeHangup('RECOVERY_ON_TIMER_EXPIRE')).toBe('Call ended (RECOVERY_ON_TIMER_EXPIRE).');
  });

  it('never passes markup or long text through', () => {
    expect(describeHangup('<img src=x onerror=alert(1)>')).toBe('Call ended (IMGSRCXONERRORALERT1).');
    expect(describeHangup('X'.repeat(100))).toBe(`Call ended (${'X'.repeat(40)}).`);
    expect(describeHangup('<>')).toBe('Call ended.');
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
