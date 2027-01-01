/** Draws the two scrolling waveforms shown during a call: your side and theirs. */
import { StreamMeter } from './audioLevel';

export interface CallAudio {
  local?: MediaStream;
  remote?: MediaStream;
}

export interface WaveformElements {
  /** Shown only while levels are really being measured. */
  panel: HTMLElement;
  local: HTMLCanvasElement;
  remote: HTMLCanvasElement;
}

const BAR_WIDTH = 3;
const BAR_GAP = 2;
const BAR_STEP = BAR_WIDTH + BAR_GAP;
/** How often a new bar appears. */
const BAR_INTERVAL_MS = 50;
/** For people who ask their device for less motion. */
const REDUCED_MOTION_INTERVAL_MS = 500;
const RESUME_RETRY_MS = 1000;

/** One side's meter, its recent levels and where they are drawn. */
class Waveform {
  private levels: number[] = [];
  private loudest = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly meter: StreamMeter,
  ) {}

  measure(stream: MediaStream | undefined): void {
    this.loudest = Math.max(this.loudest, this.meter.read(stream));
  }

  /** Adds a bar for the loudest moment since the last one, and redraws. */
  advance(): void {
    this.levels.push(this.loudest);
    this.loudest = 0;
    this.draw();
  }

  /** Forgets the last call and lets go of its audio. */
  reset(): void {
    this.levels = [];
    this.loudest = 0;
    this.meter.read(undefined);
  }

  private draw(): void {
    const { canvas } = this;
    const pen = canvas.getContext('2d');
    if (!pen) return;
    const { clientWidth: width, clientHeight: height } = canvas;
    const scale = window.devicePixelRatio || 1;
    // Setting the size also clears the canvas.
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    pen.scale(scale, scale);
    pen.fillStyle = getComputedStyle(canvas).color;

    const count = Math.ceil(width / BAR_STEP);
    this.levels = this.levels.slice(-count);
    // Newest on the right. Silence, and time before the call, is a row of dots.
    for (let age = 0; age < count; age++) {
      const level = this.levels[this.levels.length - 1 - age] ?? 0;
      const barHeight = Math.max(BAR_WIDTH, level * height);
      pen.fillRect(width - age * BAR_STEP - BAR_WIDTH, (height - barHeight) / 2, BAR_WIDTH, barHeight);
    }
  }
}

/**
 * Shows the waveforms from start() to stop(). They are an extra: if the
 * browser can't measure audio, the panel stays hidden and the call carries on.
 */
export class CallWaveforms {
  private context: AudioContext | undefined;
  private waves: { local: Waveform; remote: Waveform } | undefined;
  private frame: number | undefined;
  private lastBarAt = 0;
  private lastResumeAt = 0;

  constructor(
    private readonly elements: WaveformElements,
    private readonly getAudio: () => CallAudio,
  ) {}

  /** Call from a tap or click: browsers only let audio processing start from one. */
  prepare(): void {
    try {
      if (!this.context) {
        const context = new AudioContext();
        this.waves = {
          local: new Waveform(this.elements.local, new StreamMeter(context)),
          remote: new Waveform(this.elements.remote, new StreamMeter(context)),
        };
        this.context = context;
      }
      this.resume();
    } catch {
      this.context = undefined;
    }
  }

  /** Safe to call repeatedly during a call. */
  start(): void {
    if (this.frame !== undefined || !this.context) return;
    this.resume();
    this.frame = requestAnimationFrame(this.tick);
  }

  /** Safe to call when already stopped. Also rests audio processing, to save battery. */
  stop(): void {
    if (this.frame === undefined) return;
    cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.elements.panel.hidden = true;
    this.waves?.local.reset();
    this.waves?.remote.reset();
    void this.context?.suspend().catch(() => undefined);
  }

  private readonly tick = (now: number): void => {
    this.frame = requestAnimationFrame(this.tick);
    try {
      this.update(now);
    } catch {
      this.stop();
    }
  };

  private update(now: number): void {
    if (!this.context || !this.waves) return;
    // A flat line must mean silence, so show nothing while not measuring.
    const measuring = this.context.state === 'running';
    this.elements.panel.hidden = !measuring;
    if (!measuring) {
      // For example after a phone interrupts the page's audio.
      if (now - this.lastResumeAt >= RESUME_RETRY_MS) {
        this.lastResumeAt = now;
        this.resume();
      }
      return;
    }

    const { local, remote } = this.getAudio();
    this.waves.local.measure(local);
    this.waves.remote.measure(remote);
    if (now - this.lastBarAt < barInterval()) return;
    this.lastBarAt = now;
    this.waves.local.advance();
    this.waves.remote.advance();
  }

  private resume(): void {
    void this.context?.resume().catch(() => undefined);
  }
}

function barInterval(): number {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? REDUCED_MOTION_INTERVAL_MS : BAR_INTERVAL_MS;
}
