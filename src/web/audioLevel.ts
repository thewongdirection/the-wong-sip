/** Measures how loud an audio stream is right now, for the in-call waveforms. */

/** Quieter than this counts as silence, so line hiss draws as a flat line. */
const SILENCE_DB = -50;
/** About 43 ms at 48 kHz: longer than a screen frame, so no sound falls between reads. */
const FFT_SIZE = 2048;

/** The loudest sample, from 0 (silence) to 1 (full volume). */
export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak;
}

/** Maps a peak to 0–1 on a decibel scale, which matches how loud speech sounds. */
export function peakToLevel(peak: number): number {
  if (!(peak > 0)) return 0;
  return Math.min(1, Math.max(0, 1 - (20 * Math.log10(peak)) / SILENCE_DB));
}

/**
 * Reads the level of one side of a call. It only listens: nothing is played,
 * recorded or sent, and the call's own audio is left alone.
 */
export class StreamMeter {
  private readonly analyser: AnalyserNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private track: MediaStreamTrack | undefined;
  private source: MediaStreamAudioSourceNode | undefined;

  constructor(private readonly context: AudioContext) {
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = FFT_SIZE;
    this.samples = new Float32Array(this.analyser.fftSize);
  }

  /**
   * The level now, from 0 to 1. Pass the call's current stream every time: the
   * track can change mid-call (new microphone, reconnection) and is followed.
   */
  read(stream: MediaStream | undefined): number {
    this.follow(stream);
    if (!this.source) return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    return peakToLevel(peakOf(this.samples));
  }

  private follow(stream: MediaStream | undefined): void {
    const track = stream?.getAudioTracks()[0];
    if (track === this.track) return;
    this.source?.disconnect();
    this.source = undefined;
    this.track = track;
    if (!stream || !track) return;
    this.source = this.context.createMediaStreamSource(stream);
    this.source.connect(this.analyser);
  }
}
