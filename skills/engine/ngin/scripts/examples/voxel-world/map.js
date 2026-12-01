/**
 * Minimap pixels: a top-down colour per column with a cheap east-west
 * hill shade. Pure JS, runs in the worker.
 */

import { fbm, hash2 } from './noise.js';
import { BIOME_SANDS, BIOME_TAIGA, SEA, TREE_SPRUCE, biomeAt, biomeKind, heightAt, snowLineAt, treeAt } from './terrain.js';

const DEEP = [30, 58, 96];
const SHALLOW = [48, 86, 132];
const BLACK_SAND = [40, 38, 40];
const SNOW = [234, 238, 242];
const STONE = [92, 90, 90];
const SPRUCE = [32, 66, 46];
const DEAD = [104, 90, 72];

/**
 * @param {number} cx world x at the centre
 * @param {number} cz world z at the centre
 * @param {number} size pixels per side
 * @param {number} scale metres per pixel
 * @param {number} seed
 * @returns {Uint8ClampedArray} RGBA, row-major, north (-z) at the top
 */
export const mapPixels = (cx, cz, size, scale, seed) => {
  const data = new Uint8ClampedArray(size * size * 4);
  const half = size / 2;
  for (let py = 0; py < size; py++) {
    const z = Math.floor(cz + (py - half) * scale);
    let west = null;
    for (let px = 0; px < size; px++) {
      const x = Math.floor(cx + (px - half) * scale);
      const h = heightAt(x, z, seed);
      let c;
      if (h < SEA - 3) c = DEEP;
      else if (h <= SEA) c = SHALLOW;
      else if (h <= SEA + 1) c = BLACK_SAND;
      else if (h >= snowLineAt(x, z, seed)) c = SNOW;
      else if (west !== null && Math.abs(h - west) >= 3) c = STONE;
      else {
        const r = hash2(x, z, seed + 99);
        const tree = r > 0.98 || r < 0.02 ? treeAt(x, z, seed) : null;
        const kind = biomeKind(biomeAt(x, z, seed));
        if (tree) c = tree && tree.kind === TREE_SPRUCE ? SPRUCE : DEAD;
        else if (kind === BIOME_SANDS && h <= SEA + 8) c = BLACK_SAND;
        else {
          const t = Math.min(1, (h - SEA) / 24);
          const mossy = fbm(x / 18, z / 18, seed + 91, 2) > (kind === BIOME_TAIGA ? -0.15 : 0.22);
          c = mossy ? [84 - t * 14, 96 - t * 16, 62 - t * 8] : [104 - t * 20, 82 - t * 16, 58 - t * 10];
        }
      }
      // Hill shade from the column to the west: slopes facing east are lit.
      let shade = 1;
      if (west !== null && h > SEA) shade = Math.max(0.7, Math.min(1.2, 1 + (h - west) * 0.08));
      const i = (py * size + px) * 4;
      data[i] = c[0] * shade;
      data[i + 1] = c[1] * shade;
      data[i + 2] = c[2] * shade;
      data[i + 3] = 255;
      west = h;
    }
  }
  return data;
};
