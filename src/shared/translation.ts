/** What the page and the server both need to know about live translation. */

/** Languages Gemini Live Translate supports, by BCP-47 code. */
export const LANGUAGES: Readonly<Record<string, string>> = {
  af: 'Afrikaans', ak: 'Akan', sq: 'Albanian', am: 'Amharic', ar: 'Arabic', hy: 'Armenian', az: 'Azerbaijani',
  eu: 'Basque', be: 'Belarusian', bn: 'Bengali', bg: 'Bulgarian', my: 'Burmese', ca: 'Catalan',
  'zh-Hans': 'Chinese (Simplified)', 'zh-Hant': 'Chinese (Traditional)', hr: 'Croatian', cs: 'Czech', da: 'Danish',
  nl: 'Dutch', en: 'English', et: 'Estonian', fil: 'Filipino', fi: 'Finnish', fr: 'French', gl: 'Galician',
  ka: 'Georgian', de: 'German', el: 'Greek', gu: 'Gujarati', ha: 'Hausa', he: 'Hebrew', hi: 'Hindi', hu: 'Hungarian',
  is: 'Icelandic', id: 'Indonesian', it: 'Italian', ja: 'Japanese', jv: 'Javanese', kn: 'Kannada', kk: 'Kazakh',
  km: 'Khmer', rw: 'Kinyarwanda', ko: 'Korean', lo: 'Lao', lv: 'Latvian', lt: 'Lithuanian', mk: 'Macedonian',
  ms: 'Malay', ml: 'Malayalam', mr: 'Marathi', mn: 'Mongolian', ne: 'Nepali', no: 'Norwegian', fa: 'Persian',
  pl: 'Polish', 'pt-BR': 'Portuguese (Brazil)', 'pt-PT': 'Portuguese (Portugal)', pa: 'Punjabi', ro: 'Romanian',
  ru: 'Russian', sr: 'Serbian', sd: 'Sindhi', si: 'Sinhala', sk: 'Slovak', sl: 'Slovenian', es: 'Spanish',
  su: 'Sundanese', sw: 'Swahili', sv: 'Swedish', ta: 'Tamil', te: 'Telugu', th: 'Thai', tr: 'Turkish',
  uk: 'Ukrainian', ur: 'Urdu', uz: 'Uzbek', vi: 'Vietnamese', zu: 'Zulu',
};

/** Lets the translator work out which language is being spoken. */
export const AUTO_DETECT = 'auto';

export interface LanguagePair {
  /** A language code, or AUTO_DETECT. */
  source: string;
  target: string;
}

const isLanguage = (code: unknown): code is string => typeof code === 'string' && Object.hasOwn(LANGUAGES, code);

/** Checks untrusted input. Returns undefined unless both languages are ones we offer. */
export function parseLanguagePair(value: unknown): LanguagePair | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { source, target } = value as Record<string, unknown>;
  if (!isLanguage(target) || !(source === AUTO_DETECT || isLanguage(source))) return undefined;
  return { source, target };
}

/**
 * The Gemini session settings for one direction of a call. The server locks
 * the token to these, and the page sends the same ones when it connects.
 */
export function buildSessionSetup({ source, target }: LanguagePair): object {
  return {
    model: 'models/gemini-4-live-translate',
    ...(source === AUTO_DETECT
      ? {}
      : { systemInstruction: { parts: [{ text: `The speaker is speaking ${LANGUAGES[source]}. Translate from ${LANGUAGES[source]}.` }] } }),
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    generationConfig: {
      responseModalities: ['AUDIO'],
      // Echo, so words already in the target language are still heard.
      translationConfig: { targetLanguageCode: target, echoTargetLanguage: true },
    },
  };
}
