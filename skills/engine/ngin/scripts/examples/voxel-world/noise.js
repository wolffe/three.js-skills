/**
 * Deterministic hashing and value noise. Pure JS, no imports, so the same
 * code runs on the main thread and inside the chunk worker.
 */

/** Integer hash of (x, y, seed) to [0, 1). */
/** Mulberry32: a compact seeded stream, 0..1, from a seed in 0..1. */
export const mulberry32 = (seed) => {
  let state = (seed * 4294967296) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let v = state;
    v = Math.imul(v ^ (v >>> 15), v | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
};

export const hash2 = (x, y, seed = 0) => {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Smooth value noise in [0, 1]. */
export const valueNoise = (x, y, seed = 0) => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = fade(x - xi);
  const v = fade(y - yi);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  const ab = a + (b - a) * u;
  const cd = c + (d - c) * u;
  return ab + (cd - ab) * v;
};

/** Fractal sum of value noise in [-1, 1]. Each octave is rotated to break the grid. */
export const fbm = (x, y, seed = 0, octaves = 4, gain = 0.5) => {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  let px = x;
  let py = y;
  for (let i = 0; i < octaves; i++) {
    sum += (valueNoise(px * f, py * f, seed + i * 7919) * 2 - 1) * amp;
    norm += amp;
    amp *= gain;
    f *= 2.03;
    const rx = px * 0.8 - py * 0.6;
    const ry = px * 0.6 + py * 0.8;
    px = rx + 13.7;
    py = ry - 7.3;
  }
  return sum / norm;
};
