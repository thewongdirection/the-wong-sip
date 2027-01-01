/** Translates one side of a call, reconnecting by itself when the connection drops. */
import type { LanguagePair } from '../shared/translation';
import type { TranslationTokenResult } from './connection';
import type { SessionHandlers, TextKind, TranslationSession } from './geminiSession';

export type TranslatorState = 'off' | 'starting' | 'live' | 'failed';

export interface VoiceTranslatorDeps {
  getToken(languages: LanguagePair): Promise<TranslationTokenResult>;
  openSession(token: string, languages: LanguagePair, handlers: SessionHandlers): TranslationSession;
  onAudio(samples: Float32Array<ArrayBuffer>): void;
  onText(kind: TextKind, text: string): void;
  /** `message` says what went wrong when the state is 'failed'. */
  onState(state: TranslatorState, message?: string): void;
}

/** Waits before each reconnection attempt. After the last one it gives up. */
export const RETRY_DELAYS_MS = [0, 1000, 3000];
/** A connection that lasted this long was healthy, so the retries start over. */
export const HEALTHY_MS = 10_000;
/** Gives up on a connection that never becomes ready. */
export const READY_TIMEOUT_MS = 10_000;
/** Speech kept while connecting, in blocks of about 100 ms, so the first words aren't lost. */
export const MAX_WAITING_BLOCKS = 50;

const LOST = 'The connection to the translator was lost.';

export class VoiceTranslator {
  private languages: LanguagePair | undefined;
  private session: TranslationSession | undefined;
  private state: TranslatorState = 'off';
  private waiting: string[] = [];
  private retries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped on every connection attempt and stop, so late events from an old one are ignored. */
  private attempt = 0;

  constructor(private readonly deps: VoiceTranslatorDeps) {}

  /** Starts translating, or switches languages. Does nothing if already doing exactly that. */
  start(languages: LanguagePair): void {
    if (this.languages?.source === languages.source && this.languages.target === languages.target) return;
    this.reset();
    this.languages = languages;
    void this.connect();
  }

  stop(): void {
    if (!this.languages) return;
    this.reset();
    this.setState('off');
  }

  /** Takes the next block of speech, as base64 PCM. */
  hear(audio: string): void {
    if (this.state === 'live') this.session?.send(audio);
    else if (this.state === 'starting') {
      this.waiting.push(audio);
      if (this.waiting.length > MAX_WAITING_BLOCKS) this.waiting.shift();
    }
  }

  private async connect(): Promise<void> {
    const { languages } = this;
    if (!languages) return;
    const attempt = ++this.attempt;
    const isCurrent = () => attempt === this.attempt;
    this.setState('starting');

    const token = await this.deps.getToken(languages);
    if (!isCurrent()) return;
    if (!token.ok) {
      if (token.retry) this.reconnect(token.message);
      else this.fail(token.message);
      return;
    }

    let readyAt: number | undefined;
    this.session = this.deps.openSession(token.token, languages, {
      onReady: () => {
        if (!isCurrent() || readyAt !== undefined) return;
        readyAt = Date.now();
        clearTimeout(this.timer);
        this.setState('live');
        for (const audio of this.waiting.splice(0)) this.session?.send(audio);
      },
      onAudio: (samples) => isCurrent() && this.deps.onAudio(samples),
      onText: (kind, text) => isCurrent() && this.deps.onText(kind, text),
      onEnd: () => {
        if (!isCurrent()) return;
        if (readyAt !== undefined && Date.now() - readyAt >= HEALTHY_MS) this.retries = 0;
        this.reconnect(LOST);
      },
    });
    this.timer = setTimeout(() => this.reconnect(LOST), READY_TIMEOUT_MS);
  }

  private reconnect(reason: string): void {
    this.disconnect();
    const delay = RETRY_DELAYS_MS[this.retries++];
    if (delay === undefined) {
      this.fail(reason);
      return;
    }
    this.setState('starting');
    this.timer = setTimeout(() => void this.connect(), delay);
  }

  private fail(message: string): void {
    this.disconnect();
    this.waiting = [];
    this.setState('failed', message);
  }

  private disconnect(): void {
    this.attempt++;
    clearTimeout(this.timer);
    this.session?.close();
    this.session = undefined;
  }

  private reset(): void {
    this.disconnect();
    this.languages = undefined;
    this.waiting = [];
    this.retries = 0;
  }

  private setState(state: TranslatorState, message?: string): void {
    if (state === this.state && state !== 'failed') return;
    this.state = state;
    this.deps.onState(state, message);
  }
}
