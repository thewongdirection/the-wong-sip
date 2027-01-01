import { StreamMeter, peakOf, peakToLevel } from '../src/web/audioLevel';

describe('peakOf', () => {
  it('finds the loudest sample, either side of zero', () => {
    expect(peakOf(new Float32Array([0.1, -0.5, 0.25]))).toBe(0.5);
    expect(peakOf(new Float32Array())).toBe(0);
  });
});

describe('peakToLevel', () => {
  it('maps silence to 0 and full volume to 1', () => {
    expect(peakToLevel(0)).toBe(0);
    expect(peakToLevel(1)).toBe(1);
  });

  it('draws faint line noise as silence, and ordinary speech clearly', () => {
    expect(peakToLevel(0.002)).toBe(0);
    expect(peakToLevel(0.1)).toBeCloseTo(0.6);
  });

  it('stays within 0–1 for clipped or invalid input', () => {
    expect(peakToLevel(3)).toBe(1);
    expect(peakToLevel(Number.NaN)).toBe(0);
  });
});

describe('StreamMeter', () => {
  function setup(peak = 0.1) {
    const sources: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
    const context = {
      createAnalyser: () => ({
        fftSize: 0,
        getFloatTimeDomainData: (samples: Float32Array) => samples.fill(peak),
      }),
      createMediaStreamSource: vi.fn(() => {
        const source = { connect: vi.fn(), disconnect: vi.fn() };
        sources.push(source);
        return source;
      }),
    };
    return { meter: new StreamMeter(context as unknown as AudioContext), context, sources };
  }
  const streamOf = (...tracks: object[]) => ({ getAudioTracks: () => tracks }) as unknown as MediaStream;

  it('reads 0 until the stream has an audio track', () => {
    const { meter, context } = setup();
    expect(meter.read(undefined)).toBe(0);
    expect(meter.read(streamOf())).toBe(0);
    expect(context.createMediaStreamSource).not.toHaveBeenCalled();
  });

  it('connects once per track and follows a replaced one', () => {
    const { meter, sources } = setup();
    const stream = streamOf({});
    expect(meter.read(stream)).toBeCloseTo(0.6);
    meter.read(stream);
    expect(sources).toHaveLength(1);

    meter.read(streamOf({}));
    expect(sources).toHaveLength(2);
    expect(sources[0]!.disconnect).toHaveBeenCalledOnce();
  });

  it('lets go of the audio when the call ends', () => {
    const { meter, sources } = setup();
    meter.read(streamOf({}));
    expect(meter.read(undefined)).toBe(0);
    expect(sources[0]!.disconnect).toHaveBeenCalledOnce();
  });
});
