/**
 * Crystal clusters: grown as blocks by the terrain (flora.js growCrystal);
 * this is the registry the ground material is fed from, so it can draw its
 * caustic lines under the nearest clusters.
 */

export const createCrystalField = () => {
  /** @type {Map<string, Array<{ x: number, y: number, z: number, radius: number }>>} */
  const chunks = new Map();
  return {
    /** @param {string} key chunk key @param {Array<{ x: number, y: number, z: number, seed: number }>} clusters */
    addChunk(key, clusters) {
      if (!clusters.length) return;
      chunks.set(key, clusters.map((c) => ({ x: c.x, y: c.y, z: c.z, radius: 2.2 + c.seed * 0.8 })));
    },
    removeChunk(key) {
      chunks.delete(key);
    },
    /** The `n` nearest clusters to (x, z), nearest first. */
    nearest(x, z, n) {
      const all = [];
      for (const list of chunks.values()) {
        for (const k of list) {
          const dx = k.x - x;
          const dz = k.z - z;
          all.push({ k, d2: dx * dx + dz * dz });
        }
      }
      all.sort((a, b) => a.d2 - b.d2);
      return all.slice(0, n).map((e) => e.k);
    },
  };
};
