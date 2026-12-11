import { isE164, normalizePhoneNumber } from '../src/shared/e164';

describe('normalizePhoneNumber', () => {
  it.each([
    ['+81 3 1234 5678', '+81312345678'],
    ['+44 (20) 7946-0018', '+442079460018'],
    ['0081.3.1234.5678', '+81312345678'],
    ['+6531234567', '+6531234567'],
    [' +1 212 555 0100 ', '+12125550100'],
    ['+683 4002', '+6834002'],
    ['\u202a+81\u20113\u20111234\u20115678\u202c', '+81312345678'],
    ['+81 3 / 1234–5678', '+81312345678'],
  ])('turns %j into %s', (input, e164) => {
    expect(normalizePhoneNumber(input)).toEqual({ ok: true, e164 });
  });

  it('asks for a number when empty', () => {
    expect(normalizePhoneNumber('  ')).toEqual({ ok: false, message: 'Enter a number to call.' });
  });

  it('refuses national numbers instead of guessing a country', () => {
    const result = normalizePhoneNumber('03 1234 5678');
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain('country code');
  });

  it.each(['+0312345678', '+813', '+1234567890123456', '+81 3 1234 abcd', '++81312345678'])('rejects %j', (input) => {
    expect(normalizePhoneNumber(input).ok).toBe(false);
  });
});

describe('isE164', () => {
  it('accepts only the bare form', () => {
    expect(isE164('+81312345678')).toBe(true);
    expect(isE164('+81 3 1234 5678')).toBe(false);
    expect(isE164('81312345678')).toBe(false);
  });
});
