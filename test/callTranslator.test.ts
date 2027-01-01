import { CallTranslator, SYNC_INTERVAL_MS, type TranslationSettings } from '../src/web/callTranslator';
import type { TranslationTokenResult } from '../src/web/connection';
import type { SessionHandlers } from '../src/web/geminiSession';

const TRANSLATED = { kind: 'translated' } as unknown as MediaStreamTrack;
const OFF: TranslationSettings = {
  you: { enabled: false, source: 'auto', target: 'ja' },
  them: { enabled: false, source: 'auto', target: 'en', hear: 'translation' },
};
const you = (changes = {}): TranslationSettings => ({ ...OFF, you: { ...OFF.you, enabled: true, ...changes } });
const them = (changes = {}): TranslationSettings => ({ ...OFF, them: { ...OFF.them, enabled: true, ...changes } });

function setup(settings: TranslationSettings, options: { token?: TranslationTokenResult; audio?: 'throws' | 'rejects' } = {}) {
  const sessions: { target: string; handlers: SessionHandlers }[] = [];
  const voice = () => ({ follow: vi.fn() });
  const player = () => ({ play: vi.fn(), clear: vi.fn() });
  const audio = {
    outgoingTrack: TRANSLATED,
    resume: vi.fn(),
    rest: vi.fn(),
    ready: options.audio === 'rejects' ? Promise.reject(new Error('no worklet')) : Promise.resolve(),
    fromYou: voice(),
    fromThem: voice(),
    toYou: player(),
    toThem: player(),
  };
  const deps = {
    createAudio: vi.fn(() => {
      if (options.audio === 'throws') throw new Error('unsupported');
      return audio;
    }),
    getCallAudio: () => ({}),
    setOutgoingTrack: vi.fn(),
    muteOriginal: vi.fn(),
    getToken: vi.fn(async () => options.token ?? ({ ok: true, token: 't' } as const)),
    openSession: vi.fn((_token: string, languages: { target: string }, handlers: SessionHandlers) => {
      sessions.push({ target: languages.target, handlers });
      return { send: vi.fn(), close: vi.fn() };
    }),
    onText: vi.fn(),
    onState: vi.fn(),
  };
  const translator = new CallTranslator(deps, settings);
  return { translator, deps, audio, sessions };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const tick = () => vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);

describe('CallTranslator', () => {
  it('leaves an untranslated call alone', async () => {
    const { translator, deps } = setup(OFF);
    translator.prepare();
    translator.setPhase('connecting');
    translator.setPhase('active');
    await tick();
    expect(deps.createAudio).not.toHaveBeenCalled();
    expect(deps.getToken).not.toHaveBeenCalled();
    expect(deps.setOutgoingTrack.mock.calls.every(([track]) => track === undefined)).toBe(true);
    expect(deps.muteOriginal).not.toHaveBeenCalledWith(true);
  });

  it('never sends the microphone while your voice is translated, from before the answer on', async () => {
    const { translator, deps, sessions } = setup(you());
    translator.prepare();
    translator.setPhase('calling');
    await tick();
    expect(sessions).toHaveLength(0); // nothing is paid for until the call is answered
    translator.setPhase('active');
    await tick();
    expect(sessions.map((session) => session.target)).toEqual(['ja']);
    expect(deps.setOutgoingTrack.mock.calls.every(([track]) => track === TRANSLATED)).toBe(true);
  });

  it('still does not send the microphone when translating fails', async () => {
    const { translator, deps } = setup(you(), { token: { ok: false, message: 'x', retry: false } });
    translator.prepare();
    translator.setPhase('active');
    await tick();
    await tick();
    expect(deps.onState).toHaveBeenLastCalledWith('you', 'failed', 'x');
    expect(deps.setOutgoingTrack).toHaveBeenLastCalledWith(TRANSLATED);
  });

  it.each(['throws', 'rejects'] as const)('sends silence or translation, never the microphone, when audio %s', async (audio) => {
    const { translator, deps } = setup(you(), { audio });
    translator.prepare();
    translator.setPhase('active');
    await tick();
    expect(deps.onState).toHaveBeenCalledWith('you', 'failed', expect.stringContaining('browser'));
    expect(deps.setOutgoingTrack).toHaveBeenLastCalledWith(audio === 'throws' ? null : TRANSLATED);
  });

  it('goes back to the microphone when turned off mid-call', async () => {
    const { translator, deps } = setup(you());
    translator.prepare();
    translator.setPhase('active');
    await tick();
    translator.configure(OFF);
    expect(deps.setOutgoingTrack).toHaveBeenLastCalledWith(undefined);
    expect(deps.onState).toHaveBeenLastCalledWith('you', 'off', undefined);
  });

  it('can be turned on mid-call', async () => {
    const { translator, sessions } = setup(OFF);
    translator.setPhase('active');
    translator.configure(them());
    await tick();
    expect(sessions.map((session) => session.target)).toEqual(['en']);
  });

  it('plays only the translation of their voice, once the call is answered', async () => {
    const { translator, deps, audio, sessions } = setup(them());
    translator.prepare();
    translator.setPhase('ringing');
    expect(deps.muteOriginal).toHaveBeenLastCalledWith(false);
    translator.setPhase('active');
    await tick();
    expect(deps.muteOriginal).toHaveBeenLastCalledWith(true);
    sessions[0]!.handlers.onAudio(new Float32Array(1));
    expect(audio.toYou.play).toHaveBeenCalledOnce();
  });

  it('can keep their own voice and show the translation as text', async () => {
    const { translator, deps, audio, sessions } = setup(them({ hear: 'original' }));
    translator.prepare();
    translator.setPhase('active');
    await tick();
    sessions[0]!.handlers.onAudio(new Float32Array(1));
    sessions[0]!.handlers.onText('translation', 'Hello');
    expect(audio.toYou.play).not.toHaveBeenCalled();
    expect(deps.muteOriginal).not.toHaveBeenCalledWith(true);
    expect(deps.onText).toHaveBeenCalledWith('them', 'translation', 'Hello');
  });

  it('lets you hear them directly if their translation fails', async () => {
    const { translator, deps } = setup(them(), { token: { ok: false, message: 'x', retry: false } });
    translator.prepare();
    translator.setPhase('active');
    await tick();
    await tick();
    expect(deps.muteOriginal).toHaveBeenLastCalledWith(false);
  });

  it('stops everything when the call ends', async () => {
    const { translator, deps, audio } = setup({ you: you().you, them: them().them });
    translator.prepare();
    translator.setPhase('active');
    await tick();
    translator.setPhase('idle');
    expect(audio.rest).toHaveBeenCalledOnce();
    expect(deps.muteOriginal).toHaveBeenLastCalledWith(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
