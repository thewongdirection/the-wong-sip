/** The Web Audio side of translation: listens to call audio and plays translated speech. */
import { downsample, encodePcm, INPUT_RATE, OUTPUT_RATE } from './pcm';

const WORKLET_URL = '/capture-worklet.js';
/** Keeps everything INPUT_RATE can carry, and cuts what would turn into noise. */
const LOW_PASS_HZ = 7000;
/** A little slack before the first block, so the next one arrives in time. */
const PLAYBACK_LEAD_S = 0.1;

/** Listens to one side of the call and reports it as base64 PCM, about every 100 ms. */
export class VoiceCapture {
  private readonly input: BiquadFilterNode;
  private worklet: AudioWorkletNode | undefined;
  private track: MediaStreamTrack | undefined;
  private source: MediaStreamAudioSourceNode | undefined;

  constructor(
    private readonly context: AudioContext,
    private readonly onBlock: (audio: string) => void,
  ) {
    this.input = new BiquadFilterNode(context, { type: 'lowpass', frequency: LOW_PASS_HZ });
  }

  /** Call once the worklet module has loaded. */
  begin(): void {
    this.worklet = new AudioWorkletNode(this.context, 'capture', { channelCount: 1, channelCountMode: 'explicit' });
    this.worklet.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      if (this.track) this.onBlock(encodePcm(downsample(data, this.context.sampleRate, INPUT_RATE)));
    };
    // Its output is silent; it only runs while connected to something.
    this.input.connect(this.worklet).connect(this.context.destination);
  }

  /** Pass the current stream regularly: its track can change mid-call. */
  follow(stream: MediaStream | undefined): void {
    const track = stream?.getAudioTracks()[0];
    if (track === this.track) return;
    this.source?.disconnect();
    this.source = undefined;
    this.track = track;
    if (!stream || !track) return;
    this.source = this.context.createMediaStreamSource(stream);
    this.source.connect(this.input);
  }
}

/** Plays blocks of translated speech back to back. */
export class VoicePlayer {
  private readonly playing = new Set<AudioBufferSourceNode>();
  private nextStart = 0;

  constructor(
    private readonly context: AudioContext,
    private readonly output: AudioNode,
  ) {}

  play(samples: Float32Array<ArrayBuffer>): void {
    if (samples.length === 0) return;
    const buffer = this.context.createBuffer(1, samples.length, OUTPUT_RATE);
    buffer.copyToChannel(samples, 0);
    const node = new AudioBufferSourceNode(this.context, { buffer });
    node.connect(this.output);
    node.onended = () => this.playing.delete(node);
    this.playing.add(node);
    const now = this.context.currentTime;
    if (this.nextStart < now) this.nextStart = now + PLAYBACK_LEAD_S;
    node.start(this.nextStart);
    this.nextStart += buffer.duration;
  }

  /** Drops anything still waiting to be heard. */
  clear(): void {
    for (const node of this.playing) node.stop();
    this.playing.clear();
    this.nextStart = 0;
  }
}

/** Everything one call needs, sharing one audio context. */
export class TranslationAudio {
  private readonly context = new AudioContext();
  private readonly outgoing = this.context.createMediaStreamDestination();
  /** Your translated voice, to send down the line in place of the microphone. */
  readonly outgoingTrack = this.outgoing.stream.getAudioTracks()[0];
  readonly toThem = new VoicePlayer(this.context, this.outgoing);
  readonly toYou = new VoicePlayer(this.context, this.context.destination);
  readonly fromYou: VoiceCapture;
  readonly fromThem: VoiceCapture;
  /** Rejects if the browser can't listen to call audio. */
  readonly ready: Promise<void>;

  constructor(onBlock: { fromYou: (audio: string) => void; fromThem: (audio: string) => void }) {
    this.fromYou = new VoiceCapture(this.context, onBlock.fromYou);
    this.fromThem = new VoiceCapture(this.context, onBlock.fromThem);
    this.ready = this.context.audioWorklet.addModule(WORKLET_URL).then(() => {
      this.fromYou.begin();
      this.fromThem.begin();
    });
  }

  /** Browsers may pause audio; keep asking for it to run during a call. */
  resume(): void {
    if (this.context.state !== 'running') void this.context.resume().catch(() => undefined);
  }

  /** Rests between calls, to save battery. */
  rest(): void {
    this.fromYou.follow(undefined);
    this.fromThem.follow(undefined);
    this.toThem.clear();
    this.toYou.clear();
    void this.context.suspend().catch(() => undefined);
  }
}
