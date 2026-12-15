/**
 * World generation: a pure function from (chunk, seed) to a padded block
 * array plus a list of features, so any chunk can be built alone, in any
 * order, in a worker.
 *
 * The planet is cold and volcanic, Iceland on another world: wide black
 * sand flats, dirt plains with dead trees, grey moss valleys with spruce
 * (a quarter of them dead), basalt massifs that stand on the shore, snow
 * that comes lower where it is cold, puddles in the hollows, rare geysers,
 * brutalist structures nobody explains, and a plant that glows at night.
 *
 * Layout: blocks[index(x, y, z)] with x, z in [0, PW) covering the chunk
 * plus PAD blocks on every side, y in [0, HEIGHT). Block (x, y, z) fills
 * the unit cube from (x, y, z) to (x + 1, y + 1, z + 1) in chunk space.
 */

import { fbm, hash2 } from './noise.js';
import * as B from './blocks.js';
import { FLORA_MARGIN, BUSH_ALIVE, BUSH_DEAD, growBush, growBoulder, growBladder, growChimney, growReeds, growCrystal } from './flora.js';

/** The map still calls them trees: alive and dead bushes. */
export const TREE_SPRUCE = BUSH_ALIVE;
export const TREE_DEAD = BUSH_DEAD;

export const CHUNK = 16;
export const HEIGHT = 80;
/** Water fills every column up to and including this block row. */
export const SEA = 24;
export const PAD = 1;
export const PW = CHUNK + PAD * 2;
const STRUCT_MARGIN = 7;
/** Flat ground around the spawn, in metres, and the blend back to the terrain. */
const PLAZA_RADIUS = 18;
const PLAZA_BLEND = 14;

export const BIOME_SANDS = 0;
export const BIOME_PLAINS = 1;
export const BIOME_TAIGA = 2;

/** A spruce that died standing: a tall bare trunk with stub branches. */

const SPRUCE_CHANCE = [0.001, 0.005, 0.014];
const DEAD_CHANCE = [0.0025, 0.004, 0.003];
const GEYSER_CHANCE = 0.000075;
/** Boulders per column by biome: sands, plains, taiga. Most sit in fields of erratics, a few alone. */
const BOULDER_CHANCE = [0.006, 0.007, 0.003];
/** Structures are parked at 0 until there is a design for them; the builders stay. */
const STRUCT_CHANCE = 0;
const GLOW_CHANCE = 0.07;

export const index = (x, y, z) => (x * PW + z) * HEIGHT + y;

/**
 * Macro regions: a slow layer under the biome noise so one kind of country runs for a
 * kilometre or more: -1 sand seas, around 0 marsh and plain, +1 highlands with long ranges.
 */
export const macroAt = (x, z, seed) => fbm(x / 1500, z / 1500, seed + 301, 2);
const smooth01 = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** -1 black sand flats .. +1 spruce taiga, pushed by the macro region. */
export const biomeAt = (x, z, seed) => fbm(x / 360, z / 360, seed + 71, 3) + macroAt(x, z, seed) * 0.55;
export const biomeKind = (b) => (b < -0.2 ? BIOME_SANDS : b > 0.25 ? BIOME_TAIGA : BIOME_PLAINS);
/** Row above which the ground is snow; lower where the planet is colder. */
export const snowLineAt = (x, z, seed) => 44 - fbm(x / 520, z / 520, seed + 83, 2) * 10;

/** Top solid block row of the raw terrain at world (x, z), before the spawn plaza. */
const baseHeightAt = (x, z, seed) => {
  const cont = fbm(x / 480, z / 480, seed + 11, 3);
  const hills = fbm(x / 96, z / 96, seed + 23, 4);
  let h = SEA + 3 + cont * 15 + hills * 6;
  h += fbm(x / 40, z / 40, seed + 41, 2) * 1.5;
  // The sand flats are flat and wide: pull the relief toward a low plain.
  const b = biomeAt(x, z, seed);
  if (b < -0.2 && h > SEA + 1) {
    const t = Math.min(1, (-0.2 - b) / 0.3);
    h = h + (SEA + 3 + (h - SEA - 3) * 0.3 - h) * t;
  }
  // Under the water line the bed falls away faster: the sea is deep a few blocks out.
  if (h < SEA) h = SEA - (SEA - h) * 1.8 - 1;
  // Massifs stand wherever their own mask says, sea shore included, like
  // Vestrahorn out of the black sand: ridged noise cubed for spires, a
  // finer ridge for the side gullies, no softening until well up.
  // Highlands: the macro layer raises the massif mask so ranges run on for kilometres.
  const macro = macroAt(x, z, seed);
  const highland = smooth01(0.12, 0.5, macro);
  const massif = Math.max(0, fbm(x / 420, z / 420, seed + 61, 2) - 0.05 + highland * 0.3) * 1.6;
  if (massif > 0) {
    const ridge = 1 - Math.abs(fbm(x / 150, z / 150, seed + 37, 3));
    const spine = ridge * ridge * ridge;
    const gully = 1 - Math.abs(fbm(x / 34, z / 34, seed + 53, 2));
    h += Math.min(1, massif) * (spine * 54 + spine * gully * 10);
  }
  if (h > 62) h = 62 + (h - 62) * 0.5;
  // Marsh: in the middle band of the macro layer, low ground becomes mud at the water line
  // with pools one block deep (reeds and moss follow on their own).
  const marsh = smooth01(0.14, 0.04, Math.abs(macro - 0.02)) * smooth01(SEA + 9, SEA + 3, h);
  if (marsh > 0) {
    const pool = fbm(x / 9, z / 9, seed + 305, 2) > 0.08 ? SEA : SEA - 1;
    h += (pool - h) * marsh;
  }
  return Math.max(3, Math.min(HEIGHT - 3, Math.round(h)));
};

const dropWith = (fn, x, z, h, seed) =>
  h - Math.min(fn(x - 1, z, seed), fn(x + 1, z, seed), fn(x, z - 1, seed), fn(x, z + 1, seed));

/** First raw-terrain column near the origin that is dry and flat enough to stand on. */
const findSpawnBase = (seed) => {
  let x = 0;
  let z = 0;
  let dx = 0;
  let dz = -1;
  for (let i = 0; i < 4000; i++) {
    const h = baseHeightAt(x, z, seed);
    if (h >= SEA + 3 && h < snowLineAt(x, z, seed) - 4 && dropWith(baseHeightAt, x, z, h, seed) < 2) {
      return { x, z, h };
    }
    if (x === z || (x < 0 && x === -z) || (x > 0 && x === 1 - z)) {
      const t = dx;
      dx = -dz;
      dz = t;
    }
    x += dx * 4;
    z += dz * 4;
  }
  return { x: 0, z: 0, h: baseHeightAt(0, 0, seed) };
};

/** @type {Map<number, { x: number, z: number, h: number }>} */
const plazaBySeed = new Map();
const plazaFor = (seed) => {
  let plaza = plazaBySeed.get(seed);
  if (!plaza) {
    plaza = findSpawnBase(seed);
    plazaBySeed.set(seed, plaza);
  }
  return plaza;
};

/** Spawn column and the surface row above it: the centre of the flat plaza. */
export const findSpawn = (seed) => {
  const p = plazaFor(seed);
  return { x: p.x, z: p.z, y: p.h + 1 };
};

const plazaDistance2 = (x, z, seed) => {
  const p = plazaFor(seed);
  const dx = x - p.x;
  const dz = z - p.z;
  return dx * dx + dz * dz;
};

/** Top solid block row of the column at world (x, z): the terrain with the spawn plaza flattened in. */
export const heightAt = (x, z, seed) => {
  const h = baseHeightAt(x, z, seed);
  const d2 = plazaDistance2(x, z, seed);
  const outer = PLAZA_RADIUS + PLAZA_BLEND;
  if (d2 >= outer * outer) return h;
  const p = plazaFor(seed);
  const d = Math.sqrt(d2);
  if (d <= PLAZA_RADIUS) return p.h;
  const t = (d - PLAZA_RADIUS) / PLAZA_BLEND;
  const k = t * t * (3 - 2 * t);
  return Math.round(p.h + (h - p.h) * k);
};

const dropAt = (x, z, h, seed) => dropWith(heightAt, x, z, h, seed);

/**
 * Tree rooted at world (x, z): `{ kind, height }` or null. Spruce fills the
 * taiga and dots the plains, a quarter of them dead snags; dead trees stand
 * in the plains and, rarely, on the sands. Nothing grows under water, above
 * the snow, on cliffs or on the plaza.
 */
export const treeAt = (x, z, seed) => {
  const r = hash2(x, z, seed + 99);
  if (r > 0.02 && r < 0.98) return null; // cheap reject before any noise
  const kind = biomeKind(biomeAt(x, z, seed));
  const spruce = SPRUCE_CHANCE[kind];
  const dead = DEAD_CHANCE[kind];
  let tree = 0;
  if (r > 1 - spruce) tree = TREE_SPRUCE;
  else if (r < dead) tree = TREE_DEAD;
  if (!tree) return null;
  const h = heightAt(x, z, seed);
  if (h < SEA + 2 || h > snowLineAt(x, z, seed) - 1) return null;
  if (plazaDistance2(x, z, seed) < (PLAZA_RADIUS + 4) ** 2) return null;
  if (dropAt(x, z, h, seed) >= 3) return null;
  return { kind: tree, seed: hash2(x, z, seed + 103) };
};

/**
 * A boulder at world (x, z): `{ h, tall }` or null. Erratics left by old ice:
 * dense inside slow-noise fields, rare outside them, on dry ground that is
 * not a cliff, not the plaza and not a tree. One in five is two blocks tall.
 */
export const boulderAt = (x, z, seed) => {
  const r = hash2(x, z, seed + 171);
  const kind = biomeKind(biomeAt(x, z, seed));
  const field = fbm(x / 70, z / 70, seed + 173, 2) > 0.12;
  if (r > BOULDER_CHANCE[kind] * (field ? 1 : 0.18)) return null;
  const h = heightAt(x, z, seed);
  if (h <= SEA + 1) return null;
  if (plazaDistance2(x, z, seed) < (PLAZA_RADIUS + 2) ** 2) return null;
  if (dropAt(x, z, h, seed) >= 2) return null;
  if (treeAt(x, z, seed)) return null;
  return { h, tall: hash2(x, z, seed + 179) > 0.8 };
};

/**
 * The block on top of the column at world (x, z): moss or dirt by default; sand on the
 * seabed, the shore and the flats; gravel in gravelly ground; stone on a cliff; snow
 * above the snow line. Pure in (x, z), so a boulder rooted outside a chunk's padding
 * can still take its ground's colour.
 */
export const surfaceAt = (x, z, seed, h = heightAt(x, z, seed), drop = dropAt(x, z, h, seed)) => {
  const kind = biomeKind(biomeAt(x, z, seed));
  const shore = h <= SEA + 1;
  const seabed = h < SEA - 3;
  const flats = kind === BIOME_SANDS && h <= SEA + 8;
  const gravelly = fbm(x / 11, z / 11, seed + 97, 2) > 0.42;
  const mossy = fbm(x / 18, z / 18, seed + 91, 2) > (kind === BIOME_TAIGA ? -0.15 : 0.22);
  const g = hash2(x, z, seed + 6);
  if (seabed) return g > 0.6 ? B.GRAVEL : B.BLACK_SAND;
  if (shore) return B.BLACK_SAND;
  if (drop >= 3) return B.STONE;
  if (h >= snowLineAt(x, z, seed)) return B.SNOW;
  if (flats) return gravelly ? B.GRAVEL : B.BLACK_SAND;
  if (gravelly && g > 0.6) return B.GRAVEL;
  return mossy ? B.MOSS : B.DIRT;
};

/** Surface row of a geyser at world (x, z), or 0. Rare, on flat dry ground off the taiga. */
export const geyserAt = (x, z, seed) => {
  if (hash2(x, z, seed + 131) < 1 - GEYSER_CHANCE) return 0;
  const h = heightAt(x, z, seed);
  if (h < SEA + 2 || h >= snowLineAt(x, z, seed)) return 0;
  if (biomeKind(biomeAt(x, z, seed)) === BIOME_TAIGA) return 0;
  if (plazaDistance2(x, z, seed) < (PLAZA_RADIUS + 6) ** 2) return 0;
  if (dropAt(x, z, h, seed) >= 2) return 0;
  return h;
};

export const STRUCT_MONOLITH = 0;
export const STRUCT_BUNKER = 1;
export const STRUCT_PYLON = 2;
export const STRUCT_PLATFORM = 3;
export const STRUCT_RING = 4;
export const STRUCT_STACK = 5;

/**
 * Brutalist structure anchored at world (x, z): `{ kind, h, r }` or null.
 * Rare, on flat dry ground, away from the plaza and the snow.
 */
export const structureAt = (x, z, seed) => {
  if (STRUCT_CHANCE <= 0) return null;
  const r = hash2(x, z, seed + 171);
  if (r < 1 - STRUCT_CHANCE) return null;
  const h = heightAt(x, z, seed);
  if (h < SEA + 2 || h >= snowLineAt(x, z, seed) - 2) return null;
  if (plazaDistance2(x, z, seed) < (PLAZA_RADIUS + 12) ** 2) return null;
  if (dropAt(x, z, h, seed) >= 2) return null;
  const kind = (hash2(x, z, seed + 173) * 6) | 0;
  return { kind, h, r: hash2(x, z, seed + 179) };
};

/** True where the glowing plant grows: clumps in the moss valleys and along still water, on open ground. */
const glowAt = (x, z, seed, h, kind) => {
  if (h < SEA + 1 || h > SEA + 20) return false;
  if (hash2(x, z, seed + 153) > GLOW_CHANCE) return false;
  if (fbm(x / 14, z / 14, seed + 151, 2) < 0.55) return false;
  return kind === BIOME_TAIGA || h <= SEA + 4;
};

/**
 * @param {number} cx
 * @param {number} cz
 * @param {number} seed
 * @returns {{ blocks: Uint8Array, micro: Uint8Array, features: Array<{ type: string, x: number, y: number, z: number }> }}
 *   `micro` is the half-grid layer (two cells per block on every axis, same
 *   padded extent) that holds trees and boulders; `blocks` is the ground.
 */
export const generateChunk = (cx, cz, seed) => {
  const blocks = new Uint8Array(PW * HEIGHT * PW);
  const MW = PW * 2;
  const MH = HEIGHT * 2;
  const micro = new Uint8Array(MW * MH * MW);
  const putMicro = (mx, my, mz, id) => {
    if (mx < 0 || mz < 0 || mx >= MW || mz >= MW || my < 0 || my >= MH) return;
    micro[(mx * MW + mz) * MH + my] = id;
  };
  const features = [];
  const ox = cx * CHUNK - PAD;
  const oz = cz * CHUNK - PAD;

  // Heights for the padded area plus one ring, for the slope test.
  const HW = PW + 2;
  const hs = new Int16Array(HW * HW);
  for (let i = 0; i < HW; i++) {
    for (let k = 0; k < HW; k++) hs[i * HW + k] = heightAt(ox - 1 + i, oz - 1 + k, seed);
  }
  const hAt = (lx, lz) => hs[(lx + 1) * HW + (lz + 1)];
  const kinds = new Uint8Array(PW * PW);

  for (let lx = 0; lx < PW; lx++) {
    for (let lz = 0; lz < PW; lz++) {
      const h = hAt(lx, lz);
      const drop = h - Math.min(hAt(lx - 1, lz), hAt(lx + 1, lz), hAt(lx, lz - 1), hAt(lx, lz + 1));
      const wx = ox + lx;
      const wz = oz + lz;
      const kind = biomeKind(biomeAt(wx, wz, seed));
      kinds[lx * PW + lz] = kind;
      // Black sand is the low ground; a massif rising out of it is scree and basalt.
      const sandy = (kind === BIOME_SANDS && h <= SEA + 8) || h <= SEA + 1;
      const base = index(lx, 0, lz);

      blocks[base] = B.BEDROCK;
      for (let y = 1; y < h; y++) {
        let id = B.STONE;
        if (y >= h - 3) id = sandy ? B.BLACK_SAND : B.DIRT;
        else if (hash2(wx * 7 + y, wz * 13 - y, seed + 5) > 0.975) id = B.GRAVEL;
        blocks[base + y] = id;
      }

      blocks[base + h] = surfaceAt(wx, wz, seed, h, drop);

      for (let y = h + 1; y <= SEA; y++) blocks[base + y] = B.WATER;
    }
  }

  const put = (lx, y, lz, id, onlyAir) => {
    if (lx < 0 || lz < 0 || lx >= PW || lz >= PW || y < 0 || y >= HEIGHT) return;
    const i = index(lx, y, lz);
    if (onlyAir && blocks[i] !== B.AIR) return;
    blocks[i] = id;
  };
  const neighbourMax = (lx, lz) => Math.max(hAt(lx - 1, lz), hAt(lx + 1, lz), hAt(lx, lz - 1), hAt(lx, lz + 1));
  const neighbourMin = (lx, lz) => Math.min(hAt(lx - 1, lz), hAt(lx + 1, lz), hAt(lx, lz - 1), hAt(lx, lz + 1));

  // Puddles: a dry hollow ringed by higher ground holds a block of water.
  for (let lx = 0; lx < PW; lx++) {
    for (let lz = 0; lz < PW; lz++) {
      const h = hAt(lx, lz);
      if (h <= SEA || h + 1 >= HEIGHT) continue;
      if (neighbourMin(lx, lz) < h + 1) continue;
      const top = blocks[index(lx, h, lz)];
      if (top !== B.DIRT && top !== B.MOSS && top !== B.GRAVEL && top !== B.BLACK_SAND) continue;
      blocks[index(lx, h + 1, lz)] = B.WATER;
    }
  }

  // Terraces: a dry column with a neighbour exactly one block higher gets a
  // slab of its own material on top, so hillsides step by halves.
  for (let lx = 0; lx < PW; lx++) {
    for (let lz = 0; lz < PW; lz++) {
      const h = hAt(lx, lz);
      if (h <= SEA || h + 1 >= HEIGHT) continue;
      if (neighbourMax(lx, lz) - h !== 1) continue;
      if (blocks[index(lx, h + 1, lz)] !== B.AIR) continue;
      const slab = B.SLAB_OF[blocks[index(lx, h, lz)]];
      if (!slab || treeAt(ox + lx, oz + lz, seed)) continue;
      blocks[index(lx, h + 1, lz)] = slab;
    }
  }

  // Boulders: irregular masses of half-metre cells, their bottom row sunk into the ground.
  for (let lx = -2; lx < PW + 2; lx++) {
    for (let lz = -2; lz < PW + 2; lz++) {
      const wx = ox + lx;
      const wz = oz + lz;
      const b = boulderAt(wx, wz, seed);
      if (!b) continue;
      // A boulder is made of the ground it lies on: sand heaps on the sands, mossy earth in the valleys, stone on stone.
      const ground = surfaceAt(wx, wz, seed, b.h);
      growBoulder(putMicro, lx, b.h, lz, hash2(wx, wz, seed + 181), b.tall, B.SLAB_BASE[ground] || ground);
    }
  }

  // Bushes whose canopy can reach into the padded area, grown on the half grid.
  for (let lx = -FLORA_MARGIN; lx < PW + FLORA_MARGIN; lx++) {
    for (let lz = -FLORA_MARGIN; lz < PW + FLORA_MARGIN; lz++) {
      const wx = ox + lx;
      const wz = oz + lz;
      const bush = treeAt(wx, wz, seed);
      if (!bush) continue;
      growBush(putMicro, lx, heightAt(wx, wz, seed), lz, bush.seed, bush.kind === BUSH_ALIVE);
    }
  }

  // Bladder plants: clumps on the moss and dirt; a few per chunk are reported so they get a light at night.
  let bladders = 0;
  for (let lx = 0; lx < PW; lx++) {
    for (let lz = 0; lz < PW; lz++) {
      const wx = ox + lx;
      const wz = oz + lz;
      if (hash2(wx, wz, seed + 191) > 0.0036) continue;
      const h = hAt(lx, lz);
      if (h <= SEA || h + 2 >= HEIGHT) continue;
      const top = blocks[index(lx, h, lz)];
      if (top !== B.MOSS && top !== B.DIRT) continue;
      if (blocks[index(lx, h + 1, lz)] !== B.AIR) continue;
      if (fbm(wx / 16, wz / 16, seed + 193, 2) < 0.4) continue;
      growBladder(putMicro, lx, h, lz, hash2(wx, wz, seed + 195));
      if (bladders < 6 && lx >= PAD && lx < PAD + CHUNK && lz >= PAD && lz < PAD + CHUNK) {
        features.push({ type: 'glow', x: wx + 0.5, y: h + 1.9, z: wz + 0.5 });
        bladders++;
      }
    }
  }

  // Chimney growths: black tubes in fields on the sands and plains; a third of them vent steam.
  for (let lx = -2; lx < PW + 2; lx++) {
    for (let lz = -2; lz < PW + 2; lz++) {
      const wx = ox + lx;
      const wz = oz + lz;
      if (hash2(wx, wz, seed + 197) > 0.0012) continue;
      const h = heightAt(wx, wz, seed);
      if (h <= SEA + 1) continue;
      const kind = biomeKind(biomeAt(wx, wz, seed));
      if (kind === BIOME_TAIGA || dropAt(wx, wz, h, seed) >= 2) continue;
      if (fbm(wx / 90, wz / 90, seed + 199, 2) < 0.2) continue;
      if (plazaDistance2(wx, wz, seed) < (PLAZA_RADIUS + 4) ** 2) continue;
      const top = growChimney(putMicro, lx, h, lz, hash2(wx, wz, seed + 198));
      if (hash2(wx, wz, seed + 201) < 0.33 && lx >= PAD && lx < PAD + CHUNK && lz >= PAD && lz < PAD + CHUNK) {
        features.push({ type: 'vent', x: ox + top.mx / 2 + 0.25, y: top.my / 2, z: oz + top.mz / 2 + 0.25 });
      }
    }
  }

  // Reeds: in water one block deep with land beside it, the shore and the puddles.
  for (let lx = 0; lx < PW; lx++) {
    for (let lz = 0; lz < PW; lz++) {
      const h = hAt(lx, lz);
      if (h < SEA - 1 || h + 2 >= HEIGHT) continue;
      if (blocks[index(lx, h + 1, lz)] !== B.WATER || blocks[index(lx, h + 2, lz)] !== B.AIR) continue;
      if (neighbourMax(lx, lz) <= h) continue;
      const wx = ox + lx;
      const wz = oz + lz;
      if (hash2(wx, wz, seed + 203) > 0.4) continue;
      if (fbm(wx / 10, wz / 10, seed + 205, 2) < 0.1) continue;
      growReeds(putMicro, lx, h, lz, hash2(wx, wz, seed + 206));
    }
  }

  // Crystal clusters and seabed bubble columns: features for the main thread.
  let bubbles = 0;
  for (let lx = PAD; lx < PAD + CHUNK; lx++) {
    for (let lz = PAD; lz < PAD + CHUNK; lz++) {
      const wx = ox + lx;
      const wz = oz + lz;
      const h = hAt(lx, lz);
      if (h + 2 <= SEA) {
        // Shallow seabeds only (two or three blocks down), where the column stays under the surface and in sight.
        if (bubbles < 8 && hash2(wx, wz, seed + 211) < 0.005) {
          features.push({ type: 'bubble', x: wx + 0.5, y: h + 1.1, z: wz + 0.5 });
          bubbles++;
        }
        continue;
      }
      if (hash2(wx, wz, seed + 207) > 0.0002) continue;
      if (h <= SEA + 1 || h + 2 >= HEIGHT) continue;
      if (fbm(wx / 120, wz / 120, seed + 209, 2) < 0.25) continue;
      const top = blocks[index(lx, h, lz)];
      if (top !== B.STONE && top !== B.GRAVEL && top !== B.BLACK_SAND && top !== B.DIRT) continue;
      if (blocks[index(lx, h + 1, lz)] !== B.AIR) continue;
      if (h - neighbourMin(lx, lz) >= 3) continue;
      if (plazaDistance2(wx, wz, seed) < (PLAZA_RADIUS + 6) ** 2) continue;
      growCrystal(putMicro, lx, h, lz, hash2(wx, wz, seed + 210));
      features.push({ type: 'crystal', x: wx + 0.5, y: h + 1, z: wz + 0.5, seed: hash2(wx, wz, seed + 210) });
      features.push({ type: 'glow', x: wx + 0.5, y: h + 1.8, z: wz + 0.5 });
    }
  }

  // Structures whose footprint can reach into the padded area.
  for (let lx = -STRUCT_MARGIN; lx < PW + STRUCT_MARGIN; lx++) {
    for (let lz = -STRUCT_MARGIN; lz < PW + STRUCT_MARGIN; lz++) {
      const wx = ox + lx;
      const wz = oz + lz;
      const s = structureAt(wx, wz, seed);
      if (!s) continue;
      buildStructure(put, lx, lz, s, wx, wz, seed);
    }
  }

  // Geysers: a pool flush with the ground, reported as a feature for the main thread.
  for (let lx = 0; lx < PW; lx++) {
    for (let lz = 0; lz < PW; lz++) {
      const wx = ox + lx;
      const wz = oz + lz;
      const h = geyserAt(wx, wz, seed);
      if (!h) continue;
      put(lx, h, lz, B.WATER, false);
      put(lx, h + 1, lz, B.AIR, false);
      if (lx >= PAD && lx < PAD + CHUNK && lz >= PAD && lz < PAD + CHUNK) {
        features.push({ type: 'geyser', x: wx + 0.5, y: h + 0.9, z: wz + 0.5 });
      }
    }
  }

  // The glowing plant, last, only on open ground: a few per chunk are reported so the main thread can light them.
  let reported = 0;
  for (let lx = PAD; lx < PAD + CHUNK; lx++) {
    for (let lz = PAD; lz < PAD + CHUNK; lz++) {
      const h = hAt(lx, lz);
      const wx = ox + lx;
      const wz = oz + lz;
      if (!glowAt(wx, wz, seed, h, kinds[lx * PW + lz])) continue;
      const top = blocks[index(lx, h, lz)];
      if (top !== B.MOSS && top !== B.DIRT && top !== B.BLACK_SAND && top !== B.GRAVEL) continue;
      if (blocks[index(lx, h + 1, lz)] !== B.AIR) continue;
      blocks[index(lx, h + 1, lz)] = B.GLOW;
      if (reported < 10 && hash2(wx, wz, seed + 157) < 0.35) {
        features.push({ type: 'glow', x: wx + 0.5, y: h + 1.6, z: wz + 0.5 });
        reported++;
      }
    }
  }

  return { blocks, micro, features };
};

/**
 * Player edits, applied after generation so a chunk is always seed + edits.
 * Each edit is in world coordinates: block edits on the full grid, micro
 * edits on the half grid (two cells a block). Out-of-range edits are ignored,
 * so a neighbour's list can be passed whole.
 * @param {Uint8Array} blocks
 * @param {Uint8Array} micro
 * @param {Array<{ t: 'b' | 'm', x: number, y: number, z: number, id: number }>} edits
 */
export const applyEdits = (blocks, micro, edits, cx, cz) => {
  const ox = cx * CHUNK - PAD;
  const oz = cz * CHUNK - PAD;
  const MW = PW * 2;
  const MH = HEIGHT * 2;
  for (const e of edits) {
    if (e.t === 'b') {
      const lx = e.x - ox;
      const lz = e.z - oz;
      if (lx < 0 || lz < 0 || lx >= PW || lz >= PW || e.y < 0 || e.y >= HEIGHT) continue;
      blocks[index(lx, e.y, lz)] = e.id;
    } else {
      const mx = e.x - ox * 2;
      const mz = e.z - oz * 2;
      if (mx < 0 || mz < 0 || mx >= MW || mz >= MW || e.y < 0 || e.y >= MH) continue;
      micro[(mx * MW + mz) * MH + e.y] = e.id;
    }
  }
};

/**
 * Write one structure. `put(lx, y, lz, id, onlyAir)` is chunk-local; the
 * footprint is first filled with dark concrete from the ground up to the
 * anchor row so it sits level on uneven terrain.
 */
const buildStructure = (put, lx, lz, s, wx, wz, seed) => {
  const { kind, h, r } = s;
  const foundation = (radiusX, radiusZ) => {
    for (let dx = -radiusX; dx <= radiusX; dx++) {
      for (let dz = -radiusZ; dz <= radiusZ; dz++) {
        const ground = heightAt(wx + dx, wz + dz, seed);
        for (let y = Math.min(ground, h) + 1; y <= h; y++) put(lx + dx, y, lz + dz, B.CONCRETE_DARK, false);
        for (let y = h + 1; y <= h + 24; y++) {
          // clear anything standing in the footprint
          put(lx + dx, y, lz + dz, B.AIR, false);
        }
      }
    }
  };
  const box = (x0, y0, z0, x1, y1, z1, id, hollow = false) => {
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const edge = x === x0 || x === x1 || z === z0 || z === z1 || y === y0 || y === y1;
          if (hollow && !edge) {
            put(lx + x, y, lz + z, B.AIR, false);
            continue;
          }
          put(lx + x, y, lz + z, id, false);
        }
      }
    }
  };

  if (kind === STRUCT_MONOLITH) {
    const tall = 10 + ((r * 9) | 0);
    foundation(1, 1);
    box(-1, h + 1, -1, 1, h + tall, 1, B.CONCRETE);
    box(-1, h + tall + 1, -1, 1, h + tall + 1, 1, B.CONCRETE_DARK);
    // one slit, one side
    put(lx + 1, h + 4, lz, B.AIR, false);
    put(lx + 1, h + 5, lz, B.AIR, false);
  } else if (kind === STRUCT_BUNKER) {
    foundation(3, 2);
    box(-3, h, -2, 3, h + 3, 2, B.CONCRETE, true);
    // a door on the side the hash picks, and a slit opposite
    if (r < 0.5) {
      put(lx + 3, h + 1, lz, B.AIR, false);
      put(lx + 3, h + 2, lz, B.AIR, false);
      put(lx - 3, h + 2, lz + 1, B.AIR, false);
    } else {
      put(lx - 3, h + 1, lz, B.AIR, false);
      put(lx - 3, h + 2, lz, B.AIR, false);
      put(lx + 3, h + 2, lz - 1, B.AIR, false);
    }
    put(lx, h + 4, lz, B.RUST, false);
    put(lx, h + 5, lz, B.RUST, false);
  } else if (kind === STRUCT_PYLON) {
    foundation(0, 0);
    const tall = 12 + ((r * 6) | 0);
    for (let y = h + 1; y <= h + tall; y++) put(lx, y, lz, B.RUST, false);
    const across = r < 0.5;
    for (let d = -2; d <= 2; d++) put(lx + (across ? d : 0), h + tall, lz + (across ? 0 : d), B.RUST, false);
    for (let d = -1; d <= 1; d++) put(lx + (across ? d : 0), h + tall - 4, lz + (across ? 0 : d), B.RUST, false);
  } else if (kind === STRUCT_PLATFORM) {
    foundation(3, 3);
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) put(lx + dx, h + 1, lz + dz, B.SLAB_CONCRETE, false);
    }
    for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
      for (let y = h + 1; y <= h + 3; y++) put(lx + dx, y, lz + dz, B.RUST, false);
    }
    put(lx, h + 1, lz, B.CONCRETE_DARK, false);
    put(lx, h + 2, lz, B.CONCRETE_DARK, false);
  } else if (kind === STRUCT_RING) {
    foundation(4, 4);
    for (let dx = -4; dx <= 4; dx++) {
      for (let dz = -4; dz <= 4; dz++) {
        const d = Math.hypot(dx, dz);
        if (d < 3.4 || d > 4.5) continue;
        const gap = Math.abs(dz) <= 0 && dx > 0; // one opening on +x
        if (gap) continue;
        put(lx + dx, h + 1, lz + dz, B.CONCRETE_DARK, false);
        put(lx + dx, h + 2, lz + dz, B.CONCRETE_DARK, false);
      }
    }
    put(lx, h + 1, lz, B.RUST, false);
  } else {
    // STRUCT_STACK: three offset boxes, housing for nobody
    foundation(4, 4);
    box(-2, h + 1, -2, 2, h + 4, 2, B.CONCRETE, true);
    box(-4, h + 5, -1, 0, h + 8, 3, B.CONCRETE, true);
    box(0, h + 9, -3, 4, h + 12, 1, B.CONCRETE, true);
    put(lx + 1, h + 2, lz - 2, B.AIR, false);
    put(lx + 1, h + 3, lz - 2, B.AIR, false);
    put(lx - 4, h + 6, lz + 1, B.AIR, false);
    put(lx + 4, h + 10, lz - 1, B.AIR, false);
    put(lx - 1, h + 13, lz, B.RUST, false);
    put(lx - 1, h + 14, lz, B.RUST, false);
  }
};
