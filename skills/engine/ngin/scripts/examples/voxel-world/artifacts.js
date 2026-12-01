/**
 * Artifacts: small things lying or hovering on the ground, left by whoever
 * was here before. Each is a seeded cluster of two or three low-poly shards
 * (stretched icosahedra), dark metal with a faint teal pulse, bobbing and
 * turning slowly. Very rare.
 * One instanced mesh per chunk; the E key picks the nearest one up, and a
 * picked-up artifact stays gone when its chunk reloads.
 */

import * as THREE from 'three/webgpu';
import { color, sin, time, uniform } from 'three/tsl';
import { mulberry32 as createRandom } from './noise.js';


/**
 * @param {import('../../src/engine/Engine.js').Engine} engine
 * @param {{ taken: Set<string> }} state the keys of artifacts already picked up (persisted by the game)
 */
export const createArtifacts = (engine, state) => {
  const shard = new THREE.IcosahedronGeometry(0.5, 0);
  const glow = uniform(0);
  const material = new THREE.MeshStandardNodeMaterial({ color: 0x2b3034, roughness: 0.35, metalness: 0.85, fog: true });
  material.emissiveNode = color(0x4fd8b8).mul(sin(time.mul(2.2)).mul(0.5).add(0.5)).mul(glow.mul(0.6).add(0.3));

  /** @type {Map<string, { mesh: THREE.InstancedMesh, items: Array<{ key: string, x: number, y: number, z: number, parts: Array<number[]>, phase: number, float: boolean }> }>} */
  const chunks = new Map();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const qPart = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const build = (key, items) => {
    const old = chunks.get(key);
    if (old) {
      engine.remove(old.mesh);
      old.mesh.dispose();
      chunks.delete(key);
    }
    const count = items.reduce((n, it) => n + it.parts.length, 0);
    if (!count) return;
    const mesh = new THREE.InstancedMesh(shard, material, count);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    engine.add(mesh);
    chunks.set(key, { mesh, items });
  };

  const keyOf = (f) => `${Math.floor(f.x)},${Math.floor(f.z)}`;

  return {
    /** @param {string} chunk @param {Array<{ x: number, y: number, z: number, seed: number }>} features */
    addChunk(chunk, features) {
      const items = [];
      for (const f of features) {
        const key = keyOf(f);
        if (state.taken.has(key)) continue;
        const rng = createRandom(f.seed);
        const n = 2 + ((rng() * 2) | 0);
        const parts = [];
        // A tight cluster of shards, 6 to 14 cm, each stretched and turned its own way.
        for (let i = 0; i < n; i++) {
          const s = 0.06 + rng() * 0.08;
          parts.push([(rng() - 0.5) * 0.12, i * 0.05, (rng() - 0.5) * 0.12, s, rng() * Math.PI, rng() * Math.PI, rng() * Math.PI]);
        }
        items.push({ key, x: f.x, y: f.y, z: f.z, parts, phase: rng() * Math.PI * 2, float: rng() < 0.5 });
      }
      build(chunk, items);
    },
    removeChunk(chunk) {
      const c = chunks.get(chunk);
      if (!c) return;
      engine.remove(c.mesh);
      c.mesh.dispose();
      chunks.delete(chunk);
    },
    /** Per frame: hovering ones bob and turn; the ones on the ground only turn. */
    update(t) {
      for (const c of chunks.values()) {
        let i = 0;
        for (const it of c.items) {
          const bob = it.float ? 0.55 + Math.sin(t * 1.3 + it.phase) * 0.1 : 0.05;
          q.setFromAxisAngle(up, t * (it.float ? 0.6 : 0.15) + it.phase);
          for (const [px, py, pz, s, rx, ry, rz] of it.parts) {
            pos.set(px, py, pz).applyQuaternion(q);
            pos.x += it.x;
            pos.y += it.y + bob + s * 0.6;
            pos.z += it.z;
            scl.set(s, s * 1.7, s * 0.8);
            qPart.setFromEuler(euler.set(rx, ry, rz)).premultiply(q);
            m.compose(pos, qPart, scl);
            c.mesh.setMatrixAt(i++, m);
          }
        }
        c.mesh.instanceMatrix.needsUpdate = true;
      }
    },
    /** The nearest artifact within `radius` of (x, z), or null. */
    nearest(x, z, radius) {
      let best = null;
      for (const [chunk, c] of chunks) {
        for (const it of c.items) {
          const dx = it.x - x;
          const dz = it.z - z;
          const d2 = dx * dx + dz * dz;
          if (d2 < radius * radius && (!best || d2 < best.d2)) best = { chunk, it, d2 };
        }
      }
      return best;
    },
    /** Pick one up: remember it as taken and rebuild its chunk without it. */
    take(found) {
      state.taken.add(found.it.key);
      const c = chunks.get(found.chunk);
      if (!c) return;
      build(found.chunk, c.items.filter((it) => it !== found.it));
    },
    setGlow(v) {
      glow.value = v;
    },
  };
};
