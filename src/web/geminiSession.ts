/** One live connection to Gemini Live Translate. The only file that knows its protocol. */
import { buildSessionSetup, type LanguagePair } from '../shared/translation';
import { decodePcm, INPUT_RATE } from './pcm';

const SOCKET_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

/** What the speaker said, or its translation. */
export type TextKind = 'original' | 'translation';

export interface SessionHandlers {
  /** Gemini is ready for audio. */
  onReady(): void;
  /** Translated speech, at OUTPUT_RATE. */
  onAudio(samples: Float32Array<ArrayBuffer>): void;
  /** The next few words. */
  onText(kind: TextKind, text: string): void;
  /** The connection ended, or is about to. Not called after close(). */
  onEnd(): void;
}

export interface TranslationSession {
  /** Takes base64 PCM at INPUT_RATE. */
  send(audio: string): void;
  close(): void;
}

interface ServerMessage {
  setupComplete?: object;
  /** Gemini is about to disconnect. */
  goAway?: object;
  serverContent?: {
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: { parts?: { inlineData?: { data?: string } }[] };
  };
}

export function openTranslationSession(token: string, languages: LanguagePair, handlers: SessionHandlers): TranslationSession {
  const socket = new WebSocket(`${SOCKET_URL}?access_token=${encodeURIComponent(token)}`);
  // So messages can be read at once, in order.
  socket.binaryType = 'arraybuffer';
  let over = false;

  const finish = () => {
    if (over) return false;
    over = true;
    socket.close();
    return true;
  };
  const end = () => {
    if (finish()) handlers.onEnd();
  };

  socket.onopen = () => socket.send(JSON.stringify({ setup: buildSessionSetup(languages) }));
  socket.onclose = end;
  socket.onerror = end;
  socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
    if (over) return;
    const message = parseMessage(data);
    if (message.setupComplete) handlers.onReady();
    const content = message.serverContent;
    if (content?.inputTranscription?.text) handlers.onText('original', content.inputTranscription.text);
    if (content?.outputTranscription?.text) handlers.onText('translation', content.outputTranscription.text);
    for (const part of content?.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) handlers.onAudio(decodePcm(part.inlineData.data));
    }
    if (message.goAway) end();
  };

  return {
    send: (audio) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({ realtimeInput: { audio: { data: audio, mimeType: `audio/pcm;rate=${INPUT_RATE}` } } }));
    },
    close: () => void finish(),
  };
}

function parseMessage(data: string | ArrayBuffer): ServerMessage {
  try {
    const message: unknown = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
    return typeof message === 'object' && message !== null ? message : {};
  } catch {
    return {};
  }
}
