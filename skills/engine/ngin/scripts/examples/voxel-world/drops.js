/**
 * Dropped items: a broken block becomes a small cube of its own tiles that
 * falls, lands, spins and bobs. Within the pull range it flies to the player
 * and is collected; farther away it lies where it fell, Minecraft style, and
 * is collected when the player walks up to it. One mesh per drop (there are
 * never many), sharing the ground material and a cached geometry per block.
 */

import * as THREE from 'three/webgpu';
import * as B from './blocks.js';

const SIZE = 0.26;
const PULL_RANGE = 2.6;
const PICK_RANGE = 0.8;
const PULL_SPEED = 7;
const GRAVITY = 9;
const MAX_AGE = 300;

/** A cube whose six faces carry the block's atlas tiles, in the mesher's face order. */
const itemGeometry = (id) => {
  const geo = new THREE.BoxGeometry(SIZE, SIZE, SIZE);
  const uv = geo.attributes.uv;
  const tiles = B.FACE_TILES[id] ?? B.FACE_TILES[B.STONE];
  const cell = B.CELL_PX / B.ATLAS_PX;
  const cellV = B.CELL_PX / (B.ATLAS_ROWS * B.CELL_PX);
  const tileU = B.TILE_PX / B.ATLAS_PX;
  const tileV = B.TILE_PX / (B.ATLAS_ROWS * B.CELL_PX);
  const gutterU = B.GUTTER_PX / B.ATLAS_PX;
  const gutterV = B.GUTTER_PX / (B.ATLAS_ROWS * B.CELL_PX);
  // BoxGeometry lays its faces out +x, -x, +y, -y, +z, -z, four vertices each.
  for (let f = 0; f < 6; f++) {
    const tile = tiles[f];
    const tu = (tile % B.ATLAS_COLS) * cell + gutterU;
    const tv = Math.floor(tile / B.ATLAS_COLS) * cellV + gutterV;
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, tu + uv.getX(i) * tileU, tv + uv.getY(i) * tileV);
    }
  }
  uv.needsUpdate = true;
  const colors = new Float32Array(geo.attributes.position.count * 3).fill(1);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
};

/**
 * @param {import('../../engine/Engine.js').Engine} engine
 * @param {THREE.Material} material the ground material (atlas, vertex colours)
 * @param {{ blockAt: (x: number, y: number, z: number) => number }} world
 * @param {{ onCollect: (id: number) => void, seaLevel: number }} opts
 */
export const createDrops = (engine, material, world, opts) => {
  const geometries = new Map();
  const geometryFor = (id) => {
    let g = geometries.get(id);
    if (!g) {
      g = itemGeometry(id);
      geometries.set(id, g);
    }
    return g;
  };
  /** @type {Array<{ id: number, mesh: THREE.Mesh, vx: number, vy: number, vz: number, age: number, resting: boolean, phase: number }>} */
  const items = [];
  const liftAt = opts.liftAt ?? (() => 0);
  /** The top of the ground at a point, or null if the point is in the open: a full block's lifted top, a slab's half. */
  const groundTop = (x, y, z) => {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    const id = world.blockAt(bx, by, bz);
    if (id === B.AIR || id === B.WATER) return null;
    const h = B.BLOCK_HEIGHT[id];
    if (h >= 1) return by + 1 + (world.blockAt(bx, by + 1, bz) === B.AIR ? liftAt(bx, bz) : 0);
    return y - by < h ? by + h : null;
  };

  return {
    get count() {
      return items.length;
    },
    spawn(id, x, y, z) {
      const mesh = new THREE.Mesh(geometryFor(id), material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      engine.add(mesh);
      const a = Math.random() * Math.PI * 2;
      items.push({ id, mesh, vx: Math.cos(a) * 1.2, vy: 2.5, vz: Math.sin(a) * 1.2, age: 0, resting: false, phase: Math.random() * 6.28 });
    },
    update(dt, player) {
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        const p = it.mesh.position;
        it.age += dt;
        const dx = player.x - p.x;
        const dy = player.y + 0.9 - p.y;
        const dz = player.z - p.z;
        const d = Math.hypot(dx, dy, dz);
        if (d < PICK_RANGE || it.age > MAX_AGE) {
          engine.remove(it.mesh);
          items.splice(i, 1);
          if (d < PICK_RANGE) opts.onCollect(it.id);
          continue;
        }
        if (d < PULL_RANGE) {
          // Pulled in: straight at the player, faster the closer it gets.
          const s = (PULL_SPEED * dt) / Math.max(0.2, d);
          p.x += dx * s;
          p.y += dy * s;
          p.z += dz * s;
          it.resting = false;
        } else if (!it.resting) {
          it.vy -= GRAVITY * dt;
          p.x += it.vx * dt;
          p.y += it.vy * dt;
          p.z += it.vz * dt;
          it.vx *= 0.98;
          it.vz *= 0.98;
          // Land on the first solid block under the cube's bottom, or float on the sea.
          const bottom = p.y - SIZE * 0.5;
          const top = groundTop(p.x, bottom, p.z);
          if (top !== null) {
            p.y = top + SIZE * 0.5 + 0.02;
            it.resting = true;
          } else if (p.y < opts.seaLevel + 1 && world.blockAt(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)) === B.WATER) {
            p.y = opts.seaLevel + 1 - SIZE * 0.2;
            it.resting = true;
          } else if (p.y < 1) {
            engine.remove(it.mesh);
            items.splice(i, 1);
            continue;
          }
        } else {
          // Resting: spin and bob; fall again if the ground under it was mined.
          const bottom = p.y - SIZE * 0.5 - 0.05;
          const inWater = world.blockAt(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)) === B.WATER;
          if (groundTop(p.x, bottom, p.z) === null && !inWater) it.resting = false;
        }
        it.mesh.rotation.y += dt * 1.6;
        if (it.resting) it.mesh.position.y += Math.sin(it.age * 2.4 + it.phase) * 0.0012;
      }
    },
  };
};
