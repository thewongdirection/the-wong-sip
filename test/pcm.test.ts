import { decodePcm, downsample, encodePcm } from '../src/web/pcm';

describe('downsample', () => {
  it('keeps the duration and averages neighbouring samples', () => {
    expect([...downsample(new Float32Array([0, 0.5, 1, 1, 1, 1]), 48_000, 16_000)]).toEqual([0.5, 1]);
    expect(downsample(new Float32Array(4410), 44_100, 16_000)).toHaveLength(1600);
  });

  it('leaves audio that is already slow enough alone', () => {
    const samples = new Float32Array([0.25]);
    expect(downsample(samples, 16_000, 16_000)).toBe(samples);
  });
});

describe('encodePcm and decodePcm', () => {
  it('uses little-endian 16-bit samples', () => {
    expect(atob(encodePcm(new Float32Array([1])))).toBe('\xff\x7f');
  });

  it('round-trips, clipping anything too loud', () => {
    const [a, b, c, d] = decodePcm(encodePcm(new Float32Array([0, 0.5, 2, -2])));
    expect(a).toBe(0);
    expect(b).toBeCloseTo(0.5, 3);
    expect(c).toBeCloseTo(1, 3);
    expect(d).toBeCloseTo(-1, 3);
  });
});
