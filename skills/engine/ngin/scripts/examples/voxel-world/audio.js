/**
 * Procedural soundscape, no files: wind from filtered noise that rises with
 * altitude and weather, rain as a brighter noise bed, a geyser hiss when one
 * erupts nearby, and long silences otherwise. The context starts on the
 * first key or pointer gesture, as browsers require.
 */

const NOISE_SECONDS = 4;

const noiseBuffer = (ctx) => {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * NOISE_SECONDS, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Pink-ish: average a few white samples so the bed is not hissy.
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.12;
  }
  return buffer;
};

/**
 * @param {{ volume?: number }} [opts]
 */
export const createSoundscape = (opts = {}) => {
  /** @type {AudioContext | null} */
  let ctx = null;
  let master = null;
  let wind = null;
  let windFilter = null;
  let rain = null;
  let rainFilter = null;
  let hiss = null;
  let hissFilter = null;
  let volume = opts.volume ?? 0.6;
  let gust = 0;
  let gustTarget = 0;
  let gustTimer = 0;

  const start = () => {
    if (ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    ctx = new Ctx();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    const buffer = noiseBuffer(ctx);
    const voice = (type, frequency, q) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start(0, Math.random() * NOISE_SECONDS);
      return { gain, filter };
    };
    ({ gain: wind, filter: windFilter } = voice('lowpass', 420, 0.7));
    ({ gain: rain, filter: rainFilter } = voice('highpass', 1800, 0.5));
    ({ gain: hiss, filter: hissFilter } = voice('bandpass', 2600, 0.9));
  };

  const arm = () => {
    const once = () => {
      start();
      if (ctx?.state === 'suspended') ctx.resume();
      window.removeEventListener('keydown', once);
      window.removeEventListener('pointerdown', once);
    };
    window.addEventListener('keydown', once);
    window.addEventListener('pointerdown', once);
  };
  arm();

  const ramp = (param, value, seconds) => {
    param.cancelScheduledValues(ctx.currentTime);
    param.setTargetAtTime(value, ctx.currentTime, seconds);
  };

  return {
    /**
     * @param {number} dt
     * @param {{ altitude: number, raining: boolean, snowing: boolean, hiss: number, night: number }} state
     *   altitude in metres above the sea row; hiss 0..1 for the nearest erupting geyser
     */
    update(dt, state) {
      if (!ctx || ctx.state !== 'running') return;
      gustTimer -= dt;
      if (gustTimer <= 0) {
        gustTarget = Math.random() < 0.3 ? 0.4 + Math.random() * 0.6 : Math.random() * 0.25;
        gustTimer = 4 + Math.random() * 9;
      }
      gust += (gustTarget - gust) * Math.min(1, dt * 0.35);
      const high = Math.max(0, Math.min(1, state.altitude / 40));
      const weather = state.raining ? 0.25 : state.snowing ? 0.35 : 0;
      const windLevel = 0.05 + high * 0.25 + gust * (0.12 + high * 0.2) + weather;
      ramp(wind.gain, Math.min(0.8, windLevel), 0.8);
      ramp(windFilter.frequency, 320 + gust * 420 + high * 260, 0.8);
      ramp(rain.gain, state.raining ? 0.16 : 0, 2.5);
      ramp(rainFilter.frequency, 1600 + gust * 500, 1.5);
      ramp(hiss.gain, state.hiss * 0.5, 0.25);
      ramp(hissFilter.frequency, 2200 + state.hiss * 900, 0.3);
    },
    setVolume(v) {
      volume = Math.max(0, Math.min(1, v));
      if (master) ramp(master.gain, volume, 0.2);
    },
    get running() {
      return !!ctx && ctx.state === 'running';
    },
  };
};
