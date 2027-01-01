import { openTranslationSession } from '../src/web/geminiSession';
import { encodePcm } from '../src/web/pcm';

class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket;
  readyState = 1;
  sent: unknown[] = [];
  onopen?: () => void;
  onclose?: () => void;
  onerror?: () => void;
  onmessage?: (event: { data: unknown }) => void;
  close = vi.fn(() => this.onclose?.());
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  receive(message: object) {
    // Gemini sends JSON in binary frames.
    this.onmessage?.({ data: new TextEncoder().encode(JSON.stringify(message)).buffer });
  }
}

function setup() {
  vi.stubGlobal('WebSocket', FakeSocket);
  const handlers = { onReady: vi.fn(), onAudio: vi.fn(), onText: vi.fn(), onEnd: vi.fn() };
  const session = openTranslationSession('auth_tokens/a b', { source: 'auto', target: 'ja' }, handlers);
  return { handlers, session, socket: FakeSocket.last };
}

afterEach(() => vi.unstubAllGlobals());

describe('openTranslationSession', () => {
  it('connects with the token and sends the setup first', () => {
    const { socket, handlers } = setup();
    expect(socket.url).toMatch(/BidiGenerateContentConstrained\?access_token=auth_tokens%2Fa%20b$/);
    socket.onopen?.();
    expect(socket.sent[0]).toMatchObject({ setup: { generationConfig: { translationConfig: { targetLanguageCode: 'ja' } } } });
    socket.receive({ setupComplete: {} });
    expect(handlers.onReady).toHaveBeenCalledOnce();
  });

  it('sends speech and passes on words and translated audio', () => {
    const { socket, handlers, session } = setup();
    session.send('AAAA');
    expect(socket.sent).toEqual([{ realtimeInput: { audio: { data: 'AAAA', mimeType: 'audio/pcm;rate=16000' } } }]);
    socket.receive({
      serverContent: {
        inputTranscription: { text: 'Hello' },
        outputTranscription: { text: 'こんにちは' },
        modelTurn: { parts: [{ inlineData: { data: encodePcm(new Float32Array([0.5])) } }, {}] },
      },
    });
    expect(handlers.onText.mock.calls).toEqual([['original', 'Hello'], ['translation', 'こんにちは']]);
    expect(handlers.onAudio).toHaveBeenCalledOnce();
  });

  it('reports the end once, whether Gemini warns, errors or closes', () => {
    const { socket, handlers } = setup();
    socket.receive({ goAway: { timeLeft: '50s' } });
    socket.onerror?.();
    socket.onclose?.();
    expect(handlers.onEnd).toHaveBeenCalledOnce();
  });

  it('stays quiet after close()', () => {
    const { socket, handlers, session } = setup();
    session.close();
    socket.receive({ serverContent: { inputTranscription: { text: 'late' } } });
    expect(handlers.onEnd).not.toHaveBeenCalled();
    expect(handlers.onText).not.toHaveBeenCalled();
  });

  it('ignores messages it cannot read', () => {
    const { socket, handlers } = setup();
    socket.onmessage?.({ data: 'not json' });
    socket.onmessage?.({ data: 'null' });
    expect(handlers.onEnd).not.toHaveBeenCalled();
  });
});
