import type { TranslationTokenResult } from '../src/web/connection';
import type { SessionHandlers } from '../src/web/geminiSession';
import { HEALTHY_MS, MAX_WAITING_BLOCKS, READY_TIMEOUT_MS, RETRY_DELAYS_MS, VoiceTranslator } from '../src/web/voiceTranslator';

const PAIR = { source: 'auto', target: 'ja' };

function setup(token: TranslationTokenResult = { ok: true, token: 't' }) {
  const sessions: { handlers: SessionHandlers; send: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }[] = [];
  const deps = {
    getToken: vi.fn(async () => token),
    openSession: vi.fn((_token: string, _languages: object, handlers: SessionHandlers) => {
      const session = { handlers, send: vi.fn(), close: vi.fn() };
      sessions.push(session);
      return session;
    }),
    onAudio: vi.fn(),
    onText: vi.fn(),
    onState: vi.fn(),
  };
  const states = () => deps.onState.mock.calls.map(([state]) => state);
  return { voice: new VoiceTranslator(deps), deps, sessions, states };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe('VoiceTranslator', () => {
  it('keeps speech from while it connects, then sends it in order', async () => {
    const { voice, sessions, states } = setup();
    voice.hear('before start');
    voice.start(PAIR);
    voice.hear('one');
    await settle();
    voice.hear('two');
    sessions[0]!.handlers.onReady();
    voice.hear('three');
    expect(sessions[0]!.send.mock.calls.flat()).toEqual(['one', 'two', 'three']);
    expect(states()).toEqual(['starting', 'live']);
  });

  it('limits how much speech it keeps', async () => {
    const { voice, sessions } = setup();
    voice.start(PAIR);
    for (let i = 0; i <= MAX_WAITING_BLOCKS; i++) voice.hear(String(i));
    await settle();
    sessions[0]!.handlers.onReady();
    expect(sessions[0]!.send).toHaveBeenCalledTimes(MAX_WAITING_BLOCKS);
    expect(sessions[0]!.send.mock.calls[0]).toEqual(['1']);
  });

  it('does nothing when started again with the same languages, and reconnects for new ones', async () => {
    const { voice, deps, sessions } = setup();
    voice.start(PAIR);
    voice.start({ ...PAIR });
    await settle();
    expect(deps.openSession).toHaveBeenCalledOnce();
    voice.start({ ...PAIR, target: 'fr' });
    await settle();
    expect(sessions[0]!.close).toHaveBeenCalled();
    expect(sessions).toHaveLength(2);
  });

  it('retries a dropped connection with a new token, then gives up', async () => {
    const { voice, deps, sessions, states } = setup();
    voice.start(PAIR);
    await settle();
    for (const delay of RETRY_DELAYS_MS) {
      sessions.at(-1)!.handlers.onEnd();
      await settle(delay + 1);
    }
    expect(deps.getToken).toHaveBeenCalledTimes(1 + RETRY_DELAYS_MS.length);
    sessions.at(-1)!.handlers.onEnd();
    expect(states().at(-1)).toBe('failed');
    await settle(60_000);
    expect(sessions).toHaveLength(1 + RETRY_DELAYS_MS.length);
  });

  it('starts the retries over after a healthy connection', async () => {
    const { voice, sessions, states } = setup();
    voice.start(PAIR);
    await settle();
    for (let i = 0; i < 6; i++) {
      sessions.at(-1)!.handlers.onReady();
      await settle(HEALTHY_MS);
      sessions.at(-1)!.handlers.onEnd();
      await settle(RETRY_DELAYS_MS[0]! + 1);
    }
    expect(states()).not.toContain('failed');
  });

  it('gives up on a connection that never becomes ready', async () => {
    const { voice, sessions } = setup();
    voice.start(PAIR);
    await settle();
    await settle(READY_TIMEOUT_MS);
    await settle(RETRY_DELAYS_MS[0]! + 1);
    expect(sessions[0]!.close).toHaveBeenCalled();
    expect(sessions).toHaveLength(2);
  });

  it('fails at once when retrying cannot help', async () => {
    const { voice, deps } = setup({ ok: false, message: 'Not set up.', retry: false });
    voice.start(PAIR);
    await settle(60_000);
    expect(deps.getToken).toHaveBeenCalledOnce();
    expect(deps.onState).toHaveBeenLastCalledWith('failed', 'Not set up.');
  });

  it('ignores everything from a session after stop()', async () => {
    const { voice, deps, sessions, states } = setup();
    voice.start(PAIR);
    await settle();
    voice.stop();
    const { handlers } = sessions[0]!;
    handlers.onReady();
    handlers.onText('original', 'late');
    handlers.onAudio(new Float32Array(1));
    handlers.onEnd();
    await settle(60_000);
    expect(states()).toEqual(['starting', 'off']);
    expect(deps.onText).not.toHaveBeenCalled();
    expect(deps.onAudio).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not connect if stopped while waiting for the token', async () => {
    const { voice, deps } = setup();
    voice.start(PAIR);
    voice.stop();
    await settle();
    expect(deps.openSession).not.toHaveBeenCalled();
  });
});
