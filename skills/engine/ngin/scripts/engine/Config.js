/** @typedef {import('./Engine.js').Engine} Engine */

export const defaultConfig = () => ({
  renderer: {
    antialias: true,
    shadows: true,
    pixelRatio: 1,
  },
  physics: {
    gravity: [0, -18, 0],
  },
});

export const mergeConfig = (overrides = {}) => {
  const base = defaultConfig();
  return {
    ...base,
    ...overrides,
    renderer: { ...base.renderer, ...overrides.renderer },
    physics: { ...base.physics, ...overrides.physics },
  };
};
