/**
 * Flora and rocks on the half grid. Everything here is built from cells of
 * half a metre (two per block on each axis), written into a chunk's micro
 * layer by a `put(mx, my, mz, id)` callback in chunk-local micro coordinates
 * (the padded origin is 0). The mesher draws the layer with the same face
 * code at half scale, so colliders and lighting come for free.
 *
 * One rule for every grower: a cell is placed only if it shares a face with
 * a cell already placed. The first cells (a trunk, a boulder's heart, a
 * reed's foot) are seeded; everything else grows outward in order, so a
 * cell whose support was thinned away is simply not placed. Nothing floats.
 *
 * Pure JS: runs in the worker.
 */

import * as B from './blocks.js';
import { mulberry32 as createRandom } from './noise.js';

/** Full blocks a canopy or a boulder can reach from its root column. */
export const FLORA_MARGIN = 4;

export const BUSH_ALIVE = 1;
export const BUSH_DEAD = 2;

const between = (rng, a, b) => a + rng() * (b - a);
const pick = (rng, list) => list[(rng() * list.length) | 0];
const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** A structure under construction: cells are accepted only beside a cell already in it. */
const createStructure = (put) => {
  const cells = new Set();
  const key = (x, y, z) => ((x + 64) * 512 + (y + 64)) * 512 + (z + 64);
  const has = (x, y, z) => cells.has(key(x, y, z));
  const seed = (x, y, z, id) => {
    cells.add(key(x, y, z));
    put(x, y, z, id);
  };
  const add = (x, y, z, id) => {
    if (has(x, y, z)) return true;
    if (!(has(x - 1, y, z) || has(x + 1, y, z) || has(x, y - 1, z) || has(x, y + 1, z) || has(x, y, z - 1) || has(x, y, z + 1))) return false;
    cells.add(key(x, y, z));
    put(x, y, z, id);
    return true;
  };
  return { seed, add, has };
};

/** A 2 x 2 footprint (x..x+1, z..z+1) at one height, seeded. */
const square = (s, x, y, z, id) => {
  s.seed(x, y, z, id);
  s.seed(x + 1, y, z, id);
  s.seed(x, y, z + 1, id);
  s.seed(x + 1, y, z + 1, id);
};

/**
 * An irregular mass: an ellipsoid quantised to the grid, filled from the
 * centre out so every cell finds a neighbour, its rim thinned by `thin`.
 */
const fillMass = (s, rng, cx, cy, cz, rx, ry, rz, id, thin) => {
  const cells = [];
  for (let x = -rx; x <= rx; x++) {
    for (let y = -ry; y <= ry; y++) {
      for (let z = -rz; z <= rz; z++) {
        const d = (x * x) / (rx * rx + 0.01) + (y * y) / (ry * ry + 0.01) + (z * z) / (rz * rz + 0.01);
        if (d > 1.1) continue;
        if (d > 0.6 && rng() < thin) continue;
        cells.push([d, x, y, z]);
      }
    }
  }
  cells.sort((a, b) => a[0] - b[0]);
  for (const [, x, y, z] of cells) s.add(cx + x, cy + y, cz + z, id);
};

/**
 * A bush: a trunk of one full block, or two on top of each other, and a
 * rounded mass of leaves on it. Alive bushes are fuller and green; dead
 * ones are smaller, sparser, brown, and may carry a fungus shelf or two.
 * @param {(mx: number, my: number, mz: number, id: number) => void} put
 * @param {number} lx block column (chunk-local, padded)
 * @param {number} h ground block row
 * @param {number} lz
 * @param {number} seed 0..1
 * @param {boolean} alive
 */
export const growBush = (put, lx, h, lz, seed, alive) => {
  const rng = createRandom(seed);
  const s = createStructure(put);
  const x = lx * 2;
  const z = lz * 2;
  const y0 = (h + 1) * 2;
  const wood = alive ? B.LOG : B.DEADWOOD;
  // The leaf mass sits on the ground and wraps the trunk: its centre is at
  // half the bush's height, its bottom row in the ground row (culled), so
  // the leaves reach the ground. The trunk, one or two blocks, stays inside.
  const rx = 2 + ((rng() * 2) | 0);
  const rz = 2 + ((rng() * 2) | 0);
  const ry = alive ? 2 + ((rng() * 2) | 0) : 2;
  const tall = ry >= 3 && rng() < 0.6 ? 4 : 2;
  // One cell below ground too, so a dropped plate never shows a gap.
  for (let yy = -1; yy < tall; yy++) square(s, x, y0 + yy, z, wood);
  const cx = x + (rng() < 0.5 ? 0 : 1);
  const cz = z + (rng() < 0.5 ? 0 : 1);
  fillMass(s, rng, cx, y0 + ry - 1, cz, rx, ry, rz, alive ? B.NEEDLES : B.LEAVES_DEAD, alive ? 0.22 : 0.55);

  if (!alive) {
    const shelves = (rng() * 3) | 0;
    for (let i = 0; i < shelves; i++) {
      const [dx, dz] = pick(rng, DIRS4);
      const yy = (rng() * tall) | 0;
      s.add(dx > 0 ? x + 2 : dx < 0 ? x - 1 : x + ((rng() * 2) | 0), y0 + yy, dz > 0 ? z + 2 : dz < 0 ? z - 1 : z + ((rng() * 2) | 0), B.FUNGUS);
    }
  }
};

/**
 * A boulder: an irregular mass one to three cells in each radius, its bottom
 * row sunk into the ground, rim thinned; a few pale lichen shelves on its
 * north side. `big` boulders reach a metre and a half. `id` is the block it
 * is made of: the ground it lies on, so it takes that ground's colour.
 */
export const growBoulder = (put, lx, h, lz, seed, big = false, id = B.BOULDER) => {
  const rng = createRandom(seed);
  const s = createStructure(put);
  const rx = big ? 2 + ((rng() * 2) | 0) : 1 + ((rng() * 2) | 0);
  const rz = big ? 2 + ((rng() * 2) | 0) : 1 + ((rng() * 2) | 0);
  const ry = Math.max(1, Math.round(Math.min(rx, rz) * between(rng, 0.6, 1.1)));
  const cx = lx * 2 + 1;
  const cz = lz * 2 + 1;
  const cy = (h + 1) * 2 + ry - 1;
  s.seed(cx, cy, cz, id);
  fillMass(s, rng, cx, cy, cz, rx, ry, rz, id, 0.3);
  // Lichen: shelves that stick to the north face, only where a rock cell is there to hold them.
  let shelves = 0;
  for (let tries = 0; tries < 8 && shelves < 3; tries++) {
    const dx = Math.round(between(rng, -rx + 1, rx - 1));
    const dy = Math.round(between(rng, 0, ry));
    const dz = -rz - 1 + ((rng() * 2) | 0);
    if (s.add(cx + dx, cy + dy, cz + dz, B.LICHEN_SHELF)) shelves++;
  }
};

/**
 * A bladder plant: a short grey stalk with a pale swollen cell on top that
 * glows at night; a third carry a second bladder beside the stalk.
 */
export const growBladder = (put, lx, h, lz, seed) => {
  const rng = createRandom(seed);
  const s = createStructure(put);
  const x = lx * 2 + (rng() < 0.5 ? 0 : 1);
  const z = lz * 2 + (rng() < 0.5 ? 0 : 1);
  const y0 = (h + 1) * 2;
  const stalk = 1 + ((rng() * 2) | 0);
  for (let yy = 0; yy < stalk; yy++) s.seed(x, y0 + yy, z, B.DEADWOOD);
  s.add(x, y0 + stalk, z, B.BLADDER);
  if (rng() < 0.35) {
    const [dx, dz] = pick(rng, DIRS4);
    s.add(x + dx, y0 + stalk - 1, z + dz, B.BLADDER);
  }
};

/**
 * A chimney growth: a black tube, two cells square for its lower two thirds
 * and one cell above, three to six cells tall. Returns the top cell (micro
 * coordinates) so a vent can be placed on it.
 */
export const growChimney = (put, lx, h, lz, seed) => {
  const rng = createRandom(seed);
  const s = createStructure(put);
  const x = lx * 2;
  const z = lz * 2;
  const y0 = (h + 1) * 2;
  const height = 3 + ((rng() * 4) | 0);
  const wide = Math.max(1, Math.round(height * 0.66));
  const tx = x + (rng() < 0.5 ? 0 : 1);
  const tz = z + (rng() < 0.5 ? 0 : 1);
  for (let yy = -1; yy < height; yy++) {
    if (yy < wide) square(s, x, y0 + yy, z, B.CHIMNEY);
    else s.add(tx, y0 + yy, tz, B.CHIMNEY);
  }
  return { mx: tx, my: y0 + height, mz: tz };
};

/**
 * A crystal growth: a low spread of cells over the ground, four to nine in a
 * footprint that wanders from the seed cell, a third of them with a second
 * cell on top. Never higher than two cells (one metre).
 */
export const growCrystal = (put, lx, h, lz, seed) => {
  const rng = createRandom(seed);
  const s = createStructure(put);
  let x = lx * 2 + 1;
  let z = lz * 2 + 1;
  const y0 = (h + 1) * 2;
  const n = 4 + ((rng() * 6) | 0);
  s.seed(x, y0, z, B.CRYSTAL);
  s.seed(x, y0 - 1, z, B.CRYSTAL);
  for (let i = 1; i < n; i++) {
    const [dx, dz] = pick(rng, DIRS4);
    x += dx;
    z += dz;
    s.add(x, y0, z, B.CRYSTAL) || s.add(x, y0 - 1, z, B.CRYSTAL);
    if (rng() < 0.35) s.add(x, y0 + 1, z, B.CRYSTAL);
  }
};

/**
 * Reeds in a shallow: one to three single-cell stems on the ground under the
 * water, two to four cells tall, each at its own micro position.
 */
export const growReeds = (put, lx, h, lz, seed) => {
  const rng = createRandom(seed);
  const n = 1 + ((rng() * 3) | 0);
  const spots = [[0, 0], [1, 0], [0, 1], [1, 1]].sort(() => rng() - 0.5);
  const y0 = (h + 1) * 2;
  for (let i = 0; i < n; i++) {
    const [dx, dz] = spots[i];
    const tall = 2 + ((rng() * 3) | 0);
    for (let yy = 0; yy < tall; yy++) put(lx * 2 + dx, y0 + yy, lz * 2 + dz, B.REED);
  }
};
