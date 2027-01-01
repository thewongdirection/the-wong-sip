/**
 * Runs translation for a whole call: which side is translated, and who hears what.
 *
 * While your voice is being translated, the other side is never sent your
 * microphone, not even while the translator is connecting or has failed.
 */
import type { LanguagePair } from '../shared/translation';
import type { TranslationTokenResult } from './connection';
import type { Phase } from './phone';
import type { SessionHandlers, TextKind, TranslationSession } from './geminiSession';
import type { TranslationAudio } from './translationAudio';
import { VoiceTranslator, type TranslatorState } from './voiceTranslator';

export type Speaker = 'you' | 'them';

export interface VoiceSettings extends LanguagePair {
  enabled: boolean;
}

export interface TranslationSettings {
  you: VoiceSettings;
  them: VoiceSettings & {
    /** What you hear: the translated voice, or their own voice with the translation as text. */
    hear: 'translation' | 'original';
  };
}

type Audio = Pick<TranslationAudio, 'outgoingTrack' | 'resume' | 'rest' | 'ready'> & {
  fromYou: Pick<TranslationAudio['fromYou'], 'follow'>;
  fromThem: Pick<TranslationAudio['fromThem'], 'follow'>;
  toYou: Pick<TranslationAudio['toYou'], 'play' | 'clear'>;
  toThem: Pick<TranslationAudio['toThem'], 'play' | 'clear'>;
};

export interface CallTranslatorDeps {
  createAudio(onBlock: { fromYou: (audio: string) => void; fromThem: (audio: string) => void }): Audio;
  getCallAudio(): { local?: MediaStream; remote?: MediaStream };
  /** Sends this track instead of the microphone. Null sends nothing; undefined goes back to the microphone. */
  setOutgoingTrack(track: MediaStreamTrack | null | undefined): void;
  /** Silences the other side's own voice on this device. */
  muteOriginal(muted: boolean): void;
  getToken(languages: LanguagePair): Promise<TranslationTokenResult>;
  openSession(token: string, languages: LanguagePair, handlers: SessionHandlers): TranslationSession;
  onText(speaker: Speaker, kind: TextKind, text: string): void;
  onState(speaker: Speaker, state: TranslatorState, message?: string): void;
}

/**
 * How often to check for a replaced microphone, stream or connection. Short,
 * because the SDK sends the new microphone until the next check.
 */
export const SYNC_INTERVAL_MS = 25;
const UNSUPPORTED = 'This browser can’t translate calls.';

export class CallTranslator {
  private settings: TranslationSettings;
  private phase: Phase = 'idle';
  private audio: Audio | undefined;
  private audioReady = false;
  private audioBroken = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly states: Record<Speaker, TranslatorState> = { you: 'off', them: 'off' };
  private readonly you: VoiceTranslator;
  private readonly them: VoiceTranslator;

  constructor(
    private readonly deps: CallTranslatorDeps,
    settings: TranslationSettings,
  ) {
    this.settings = settings;
    this.you = this.createVoice('you', (samples) => this.audio?.toThem.play(samples));
    this.them = this.createVoice('them', (samples) => {
      if (this.settings.them.hear === 'translation') this.audio?.toYou.play(samples);
    });
  }

  /** Call from a tap or click: browsers only let audio start from one. */
  prepare(): void {
    if (!this.wanted) return;
    if (!this.audio && !this.audioBroken) this.openAudio();
    this.audio?.resume();
  }

  /** Can be called at any time, including during a call. */
  configure(settings: TranslationSettings): void {
    const hearChanged = settings.them.hear !== this.settings.them.hear;
    this.settings = settings;
    if (hearChanged) this.audio?.toYou.clear();
    if (this.phase !== 'idle') {
      this.prepare();
      this.sync();
    }
  }

  /** Follows the call from dialling to hanging up. */
  setPhase(phase: Phase): void {
    if (phase === this.phase) return;
    this.phase = phase;
    if (phase === 'idle') {
      clearInterval(this.timer);
      this.timer = undefined;
      this.you.stop();
      this.them.stop();
      this.deps.muteOriginal(false);
      this.audio?.rest();
      return;
    }
    this.timer ??= setInterval(() => this.sync(), SYNC_INTERVAL_MS);
    this.sync();
  }

  private get wanted(): boolean {
    return this.settings.you.enabled || this.settings.them.enabled;
  }

  /** Brings everything in line with the settings and the call as it is now. */
  private sync(): void {
    const { you, them } = this.settings;
    const { audio } = this;
    this.deps.setOutgoingTrack(you.enabled ? (audio?.outgoingTrack ?? null) : undefined);
    if (audio && this.wanted) audio.resume();

    const canRun = this.phase === 'active' && this.audioReady;
    const streams = this.deps.getCallAudio();
    this.run(this.you, you, canRun);
    this.run(this.them, them, canRun);
    audio?.fromYou.follow(canRun && you.enabled ? streams.local : undefined);
    audio?.fromThem.follow(canRun && them.enabled ? streams.remote : undefined);
    if (!you.enabled) audio?.toThem.clear();
    if (!them.enabled) audio?.toYou.clear();

    // If their translation fails, hear them directly rather than nothing.
    const replaced = them.enabled && them.hear === 'translation';
    this.deps.muteOriginal(replaced && this.phase === 'active' && !this.audioBroken && this.states.them !== 'failed');
    if (this.audioBroken) this.reportBroken();
  }

  private run(voice: VoiceTranslator, { enabled, source, target }: VoiceSettings, canRun: boolean): void {
    if (enabled && canRun) voice.start({ source, target });
    else voice.stop();
  }

  private createVoice(speaker: Speaker, onAudio: (samples: Float32Array<ArrayBuffer>) => void): VoiceTranslator {
    return new VoiceTranslator({
      getToken: this.deps.getToken,
      openSession: this.deps.openSession,
      onAudio,
      onText: (kind, text) => this.deps.onText(speaker, kind, text),
      onState: (state, message) => this.setState(speaker, state, message),
    });
  }

  private setState(speaker: Speaker, state: TranslatorState, message?: string): void {
    this.states[speaker] = state;
    this.deps.onState(speaker, state, message);
  }

  private openAudio(): void {
    try {
      const audio = this.deps.createAudio({
        fromYou: (block) => this.you.hear(block),
        fromThem: (block) => this.them.hear(block),
      });
      this.audio = audio;
      audio.ready.then(
        () => {
          this.audioReady = true;
        },
        () => {
          this.audioBroken = true;
        },
      );
    } catch {
      this.audioBroken = true;
    }
  }

  private reportBroken(): void {
    for (const speaker of ['you', 'them'] as const) {
      const state = this.settings[speaker].enabled ? 'failed' : 'off';
      if (this.states[speaker] !== state) this.setState(speaker, state, UNSUPPORTED);
    }
  }
}
