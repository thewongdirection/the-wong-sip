/**
 * The calling logic behind the dial pad: gets a token, logs the Telnyx client
 * in, places one outbound call at a time and reports what is happening.
 *
 * The Telnyx SDK is reached only through the small RtcClient / RtcCall
 * interfaces below, so this file can be tested without a browser.
 */
import { normalizePhoneNumber } from '../shared/e164';
import { describeHangup, phaseForState, type CallPhase, type HangupInfo } from './callStatus';
import type { TokenResult } from './connection';

export interface RtcCall {
  readonly id: string;
  /** Your microphone, once it is open. */
  readonly localStream?: MediaStream;
  /** The other side's audio, once it arrives. */
  readonly remoteStream?: MediaStream;
  hangup(): unknown;
  dtmf(digit: string): void;
  muteAudio(): void;
  unmuteAudio(): void;
  /** Sends this track instead of the microphone. Null sends nothing; undefined goes back to the microphone. */
  setOutgoingTrack(track: MediaStreamTrack | null | undefined): void;
}

export interface RtcNotification {
  type: string;
  call?: { id?: string; state?: string } & HangupInfo;
}

/** The parts of the SDK's `telnyx.error` event this file reads. */
export interface RtcErrorEvent {
  error?: { code?: number; fatal?: boolean };
  callId?: string;
  /** Set when the SDK is still trying to recover the call by itself. */
  recoverable?: boolean;
}

export interface RtcClient {
  on(event: string, handler: (payload: unknown) => void): unknown;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  newCall(options: { destinationNumber: string; callerNumber?: string; audio: true; video: false }): RtcCall;
}

export type Phase = 'idle' | 'connecting' | Exclude<CallPhase, 'ended'>;

export interface PhoneView {
  phase: Phase;
  message: string;
  isError: boolean;
  muted: boolean;
  /** Number being called, in E.164 form, while a call is up. */
  number?: string;
  /** When the call was answered, in ms since the epoch. */
  answeredAt?: number;
}

export interface PhoneDeps {
  getToken: () => Promise<TokenResult>;
  createClient: (token: string) => RtcClient;
  onChange: (view: PhoneView) => void;
  now?: () => number;
  /** How long to wait for the Telnyx login before giving up. */
  readyTimeoutMs?: number;
}

/** Telnyx login tokens last 24 hours; renew well before that. */
export const TOKEN_MAX_AGE_MS = 20 * 60 * 60 * 1000;

/** Answered calls are hung up after this long, so a forgotten call can't run up a bill. */
export const MAX_CALL_MS = 60 * 60 * 1000;
/** How long before the limit the page starts warning about it. */
export const LIMIT_WARNING_MS = 2 * 60 * 1000;
const LIMIT_CHECK_INTERVAL_MS = 1000;
const LIMIT_TEXT = `${MAX_CALL_MS / 60_000}-minute limit`;

const DEFAULT_READY_TIMEOUT_MS = 15_000;
const DTMF_DIGIT = /^[0-9*#]$/;

/** Telnyx SDK error codes (ITelnyxError.code) that this file treats specially. */
const LOGIN_ERRORS = new Set([46001, 46002, 46003]);
const MICROPHONE_ERRORS = new Set([42001, 42002, 42003]);
/** Reconnection gave up, or the call could not be carried over to the new connection. */
const SESSION_LOST_ERRORS = new Set([45003, 48501]);

const MESSAGES = {
  ready: 'Ready.',
  connecting: 'Connecting…',
  cancelled: 'Call cancelled.',
  ended: 'Call ended.',
  connected: 'Connected.',
  ringing: 'Ringing…',
  reconnecting: 'Reconnecting…',
  limitNear: `This call will end soon: it is close to the ${LIMIT_TEXT}.`,
  limitReached: `Call ended: it reached the ${LIMIT_TEXT}.`,
  loginRefused: 'Telnyx refused the login. Reload the page and try again.',
  unreachable: 'Could not reach Telnyx. Check your connection and try again.',
  noResponse: 'Telnyx did not respond. Check your connection and try again.',
  notStarted: 'The call could not be started.',
  callFailed: 'The call dropped because of a connection error.',
  connectionLost: 'The connection to Telnyx was lost.',
  microphone: 'Microphone access was blocked. Allow the microphone for this site and try again.',
} as const;

const IDLE: PhoneView = { phase: 'idle', message: MESSAGES.ready, isError: false, muted: false };

interface Session {
  client: RtcClient;
  callerNumber?: string;
  createdAt: number;
  /** True while the socket is up and logged in. */
  online: boolean;
}

export class Phone {
  private view: PhoneView = IDLE;
  private session: Session | undefined;
  /** A login in progress, shared so a cancel-and-redial doesn't start a second one. */
  private pendingLogin: Promise<Session> | undefined;
  private call: RtcCall | undefined;
  /** Bumped on every dial and hang-up, so a slow login can't revive a cancelled dial. */
  private attempt = 0;
  /** Runs only while a call is answered. */
  private limitTimer: ReturnType<typeof setInterval> | undefined;
  private readonly now: () => number;

  constructor(private readonly deps: PhoneDeps) {
    this.now = deps.now ?? Date.now;
  }

  get current(): PhoneView {
    return this.view;
  }

  /** True while a call is being set up or is in progress. */
  get busy(): boolean {
    return this.view.phase !== 'idle';
  }

  /** See RtcCall.setOutgoingTrack. The SDK may undo it mid-call, so repeat it regularly. */
  setOutgoingTrack(track: MediaStreamTrack | null | undefined): void {
    this.call?.setOutgoingTrack(track);
  }

  /** The current call's audio, to listen to without changing it. */
  get audio(): { local?: MediaStream; remote?: MediaStream } {
    return { local: this.call?.localStream, remote: this.call?.remoteStream };
  }

  async dial(input: string): Promise<void> {
    if (this.busy) return;
    const number = normalizePhoneNumber(input);
    if (!number.ok) {
      this.update({ ...IDLE, message: number.message, isError: true });
      return;
    }

    const attempt = ++this.attempt;
    this.update({ phase: 'connecting', message: MESSAGES.connecting, isError: false, muted: false, number: number.e164 });
    let session: Session;
    try {
      session = await this.readySession();
    } catch (error) {
      if (attempt === this.attempt) {
        this.update({ ...IDLE, message: error instanceof Error ? error.message : MESSAGES.unreachable, isError: true });
      }
      return;
    }
    if (attempt !== this.attempt) return; // cancelled while connecting

    try {
      this.call = session.client.newCall({
        destinationNumber: number.e164,
        ...(session.callerNumber ? { callerNumber: session.callerNumber } : {}),
        audio: true,
        video: false,
      });
    } catch {
      this.update({ ...IDLE, message: MESSAGES.notStarted, isError: true });
      return;
    }
    this.update({ ...this.view, phase: 'calling', message: `Calling ${number.e164}…` });
  }

  hangup(): void {
    this.attempt++;
    if (this.call) this.endCall(MESSAGES.ended);
    else if (this.view.phase === 'connecting') this.update({ ...IDLE, message: MESSAGES.cancelled });
  }

  toggleMute(): void {
    if (!this.call || this.view.phase !== 'active') return;
    if (this.view.muted) this.call.unmuteAudio();
    else this.call.muteAudio();
    this.update({ ...this.view, muted: !this.view.muted });
  }

  /** Sends a keypad tone during an answered call, for menus like "press 1". */
  sendDigit(digit: string): void {
    if (!this.call || this.view.phase !== 'active' || !DTMF_DIGIT.test(digit)) return;
    this.call.dtmf(digit);
  }

  private readySession(): Promise<Session> {
    if (this.pendingLogin) return this.pendingLogin;
    const existing = this.session;
    if (existing?.online && this.now() - existing.createdAt < TOKEN_MAX_AGE_MS) return Promise.resolve(existing);
    this.dropSession();
    const login = this.login().finally(() => {
      if (this.pendingLogin === login) this.pendingLogin = undefined;
    });
    this.pendingLogin = login;
    return login;
  }

  private async login(): Promise<Session> {
    const token = await this.deps.getToken();
    if (!token.ok) throw new Error(token.message);

    const client = this.deps.createClient(token.token);
    const session: Session = { client, callerNumber: token.callerNumber, createdAt: this.now(), online: false };
    this.session = session;
    try {
      await this.waitForLogin(session);
      return session;
    } catch (error) {
      if (this.session === session) this.dropSession();
      throw error;
    }
  }

  private waitForLogin(session: Session): Promise<void> {
    const { client } = session;
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => fail(MESSAGES.noResponse), this.deps.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
      const fail = (message: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(message));
      };
      const isCurrent = () => this.session === session;

      client.on('telnyx.ready', () => {
        session.online = true;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        } else if (isCurrent()) {
          this.onReconnected();
        }
      });
      client.on('telnyx.error', (payload) => {
        const event = (payload ?? {}) as RtcErrorEvent;
        if (!settled) {
          const code = event.error?.code;
          if (code !== undefined && LOGIN_ERRORS.has(code)) fail(MESSAGES.loginRefused);
          else if (event.error?.fatal === true) fail(MESSAGES.unreachable);
          return; // non-fatal errors during login: wait for ready or the timeout
        }
        if (isCurrent()) this.onClientError(event);
      });
      client.on('telnyx.socket.close', () => {
        session.online = false;
        if (isCurrent()) this.onSocketClosed();
      });
      client.on('telnyx.notification', (event) => {
        if (isCurrent()) this.onNotification(event as RtcNotification);
      });
      client.connect().catch(() => fail(MESSAGES.unreachable));
    });
  }

  private onNotification(event: RtcNotification): void {
    if (!this.call) return;
    if (event.type === 'userMediaError') {
      if (!event.call?.id || event.call.id === this.call.id) this.endCall(MESSAGES.microphone, true);
      return;
    }
    if (event.type !== 'callUpdate' || event.call?.id !== this.call.id) return;

    const phase = phaseForState(event.call.state);
    if (phase === 'ended') {
      // The call is already over at Telnyx; nothing to hang up.
      this.call = undefined;
      const numbers = { from: this.session?.callerNumber, to: this.view.number };
      this.update({ ...IDLE, message: describeHangup(event.call, numbers) });
    } else if (phase === 'active' && this.view.phase !== 'active') {
      this.update({ ...this.view, phase, message: MESSAGES.connected, answeredAt: this.now() });
      this.limitTimer = setInterval(() => this.checkCallLimit(), LIMIT_CHECK_INTERVAL_MS);
    } else if (phase === 'ringing' && this.view.phase !== 'ringing') {
      this.update({ ...this.view, phase, message: MESSAGES.ringing });
    }
  }

  /**
   * Warns near the call-length limit and hangs up at it. Compares clock times
   * on every tick because a single long timer pauses while the device sleeps.
   */
  private checkCallLimit(): void {
    const elapsed = this.callElapsedMs();
    if (elapsed >= MAX_CALL_MS) this.endCall(MESSAGES.limitReached);
    else if (this.view.message === MESSAGES.connected && this.phaseMessage() !== MESSAGES.connected) {
      this.update({ ...this.view, message: this.phaseMessage() });
    }
  }

  private callElapsedMs(): number {
    return this.view.answeredAt === undefined ? 0 : this.now() - this.view.answeredAt;
  }

  /**
   * Errors after login. Non-fatal ones (a brief network drop, an ICE restart)
   * and ones the SDK is recovering from are left to the SDK. A fatal error for
   * our call ends that call; a fatal error for the whole session also logs out.
   */
  private onClientError(event: RtcErrorEvent): void {
    if (event.recoverable) return;
    const code = event.error?.code;
    const ours = this.call !== undefined && event.callId === this.call.id;
    if (ours && code !== undefined && MICROPHONE_ERRORS.has(code)) {
      this.endCall(MESSAGES.microphone, true);
      return;
    }
    const fatal = event.error?.fatal === true || (code !== undefined && SESSION_LOST_ERRORS.has(code));
    if (!fatal) return;
    if (event.callId !== undefined) {
      if (ours) this.endCall(MESSAGES.callFailed, true);
      return; // an error for some other, older call
    }
    if (this.call) this.endCall(MESSAGES.connectionLost, true);
    this.dropSession();
  }

  /** The SDK reconnects by itself and tries to keep the call; show that, and keep the call. */
  private onSocketClosed(): void {
    if (this.call) this.update({ ...this.view, message: MESSAGES.reconnecting });
  }

  private onReconnected(): void {
    if (this.call && this.view.message === MESSAGES.reconnecting) this.update({ ...this.view, message: this.phaseMessage() });
  }

  private phaseMessage(): string {
    if (this.view.phase === 'active') {
      return this.callElapsedMs() >= MAX_CALL_MS - LIMIT_WARNING_MS ? MESSAGES.limitNear : MESSAGES.connected;
    }
    if (this.view.phase === 'ringing') return MESSAGES.ringing;
    return `Calling ${this.view.number ?? ''}…`;
  }

  /** Forgets the current call, hangs it up at Telnyx and shows the dial pad again. */
  private endCall(message: string, isError = false): void {
    const call = this.call;
    this.call = undefined;
    this.update({ ...IDLE, message, isError });
    if (call) {
      // Telnyx's own hang-up event for it is then ignored, since the call is forgotten.
      void Promise.resolve()
        .then(() => call.hangup())
        .catch(() => undefined);
    }
  }

  private dropSession(): void {
    const session = this.session;
    this.session = undefined;
    if (session) void session.client.disconnect().catch(() => undefined);
  }

  private update(view: PhoneView): void {
    this.view = view;
    if (view.phase !== 'active') {
      clearInterval(this.limitTimer);
      this.limitTimer = undefined;
    }
    this.deps.onChange(view);
  }
}
