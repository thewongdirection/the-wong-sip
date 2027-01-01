/** The live translation settings and captions on the page. */
import { AUTO_DETECT, LANGUAGES } from '../shared/translation';
import type { Speaker, TranslationSettings } from './callTranslator';
import { CaptionLog, type Caption } from './captions';
import { element } from './dom';
import type { TextKind } from './geminiSession';
import type { TranslatorState } from './voiceTranslator';

const SPEAKER_NAMES: Record<Speaker, string> = { you: 'You', them: 'Them' };
/** Within this many pixels of the end counts as reading the latest caption. */
const NEAR_END_PX = 40;

/** What a failure means for the call, since each side falls back differently. */
const AFTER_FAILURE: Record<Speaker, string> = {
  you: 'They can’t hear you. Turn off “Translate my voice” to speak directly.',
  them: 'You are hearing their own voice.',
};

function describeState(speaker: Speaker, state: TranslatorState, message = ''): string {
  switch (state) {
    case 'off':
      return '';
    case 'starting':
      return speaker === 'you' ? 'Connecting… They’ll hear you once this is ready.' : 'Connecting…';
    case 'live':
      return 'Translating.';
    case 'failed':
      return `${message} ${AFTER_FAILURE[speaker]}`;
  }
}

function fillLanguages(select: HTMLSelectElement, selected: string): void {
  if (select.dataset.autoDetect !== undefined) select.add(new Option('Auto-detect', AUTO_DETECT));
  for (const [code, name] of Object.entries(LANGUAGES)) select.add(new Option(name, code));
  select.value = selected;
}

export class TranslationPanel {
  private readonly you = {
    enabled: element<HTMLInputElement>('#translate-you'),
    source: element<HTMLSelectElement>('#you-source'),
    target: element<HTMLSelectElement>('#you-target'),
  };
  private readonly them = {
    enabled: element<HTMLInputElement>('#translate-them'),
    source: element<HTMLSelectElement>('#them-source'),
    target: element<HTMLSelectElement>('#them-target'),
    hear: element<HTMLSelectElement>('#them-hear'),
  };
  private readonly states: Record<Speaker, HTMLElement> = { you: element('#you-state'), them: element('#them-state') };
  private readonly list = element('#captions');
  private log = new CaptionLog();
  private readonly rows = new Map<Caption, Record<TextKind, HTMLElement>>();

  constructor(onChange: (settings: TranslationSettings) => void) {
    fillLanguages(this.you.source, AUTO_DETECT);
    fillLanguages(this.you.target, 'ja');
    fillLanguages(this.them.source, AUTO_DETECT);
    fillLanguages(this.them.target, 'en');
    element('#translation').addEventListener('change', () => onChange(this.settings));
  }

  get settings(): TranslationSettings {
    const { you, them } = this;
    return {
      you: { enabled: you.enabled.checked, source: you.source.value, target: you.target.value },
      them: {
        enabled: them.enabled.checked,
        source: them.source.value,
        target: them.target.value,
        hear: them.hear.value === 'original' ? 'original' : 'translation',
      },
    };
  }

  showState(speaker: Speaker, state: TranslatorState, message?: string): void {
    const line = this.states[speaker];
    line.textContent = describeState(speaker, state, message);
    line.className = state === 'failed' ? 'error' : 'muted';
  }

  addText(speaker: Speaker, kind: TextKind, text: string): void {
    const { list } = this;
    const following = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END_PX;
    const caption = this.log.add(speaker, kind, text, Date.now());
    const row = this.rows.get(caption) ?? this.addRow(caption);
    row[kind].textContent = caption[kind];
    list.hidden = false;
    if (following) list.scrollTop = list.scrollHeight;
  }

  /** Captions stay on the page after a call, until the next one starts. */
  clearCaptions(): void {
    this.log = new CaptionLog();
    this.rows.clear();
    this.list.replaceChildren();
    this.list.hidden = true;
  }

  private addRow(caption: Caption): Record<TextKind, HTMLElement> {
    const item = document.createElement('li');
    item.className = caption.speaker;
    const name = document.createElement('strong');
    name.textContent = SPEAKER_NAMES[caption.speaker];
    const translation = document.createElement('p');
    // Helps the browser choose the right letter shapes and reading voice.
    translation.lang = this[caption.speaker].target.value;
    const original = document.createElement('p');
    original.className = 'muted';
    item.append(name, translation, original);
    this.list.append(item);
    const row = { original, translation };
    this.rows.set(caption, row);
    return row;
  }
}
