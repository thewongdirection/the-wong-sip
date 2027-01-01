/** Groups the words from both sides of a call into captions. */
import type { Speaker } from './callTranslator';
import type { TextKind } from './geminiSession';

export interface Caption {
  speaker: Speaker;
  original: string;
  translation: string;
  updatedAt: number;
}

/** A longer silence than this starts a new caption. */
export const PAUSE_MS = 3000;

export class CaptionLog {
  readonly captions: Caption[] = [];
  private readonly open: Partial<Record<Speaker, Caption>> = {};

  /** Adds words and returns the caption they went into. Each speaker has their own, so talking over each other stays readable. */
  add(speaker: Speaker, kind: TextKind, text: string, now: number): Caption {
    let caption = this.open[speaker];
    if (!caption || now - caption.updatedAt > PAUSE_MS) {
      caption = { speaker, original: '', translation: '', updatedAt: now };
      this.open[speaker] = caption;
      this.captions.push(caption);
    }
    caption[kind] += text;
    caption.updatedAt = now;
    return caption;
  }
}
