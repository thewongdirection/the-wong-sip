/**
 * Phone numbers in international (E.164) form: "+" then 7 to 15 digits,
 * not starting with 0. Shared by the server (caller ID setting) and the page
 * (numbers typed into the dial pad).
 */

export const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

export type NumberResult = { ok: true; e164: string } | { ok: false; message: string };

/**
 * Spacing, brackets, dots, slashes, hyphens and dashes, and the invisible
 * direction marks that come with numbers copied from contacts or web pages.
 */
const SEPARATORS = /[\s()./\-\u2010-\u2015\u200e\u200f\u202a-\u202e]/g;

/**
 * Turns what was typed into an E.164 number. Accepts spaces, dashes, dots and
 * brackets, and "00" as the international prefix. National numbers without a
 * country code are refused rather than guessed.
 */
export function normalizePhoneNumber(input: string): NumberResult {
  let value = input.replace(SEPARATORS, '');
  if (value === '') return { ok: false, message: 'Enter a number to call.' };
  if (value.startsWith('00')) value = `+${value.slice(2)}`;
  if (!value.startsWith('+')) {
    return { ok: false, message: 'Start with + and the country code, for example +81 3 1234 5678.' };
  }
  if (!E164_PATTERN.test(value)) {
    return { ok: false, message: 'That doesn’t look like a full international number.' };
  }
  return { ok: true, e164: value };
}

export function isE164(value: string): boolean {
  return E164_PATTERN.test(value);
}
