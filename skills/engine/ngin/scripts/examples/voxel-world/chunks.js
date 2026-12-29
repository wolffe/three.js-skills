/**
 * Chunk streaming: a ring of meshed chunks around the player, built in
 * workers nearest-first, with Jolt colliders only in the inner ring.
 * Unloading removes the mesh, its geometry and its static body.
 */

import * as THREE from 'three/webgpu';
import { CHUNK, HEIGHT, PAD, PW, index } from './terrain.js';
import * as B from './blocks.js';

const MW = PW * 2;
const MH = HEIGHT * 2;

const key = (cx, cz) => `${cx},${cz}`;
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/**
 * @param {import('../../src/engine/Engine.js').Engine} engine
 * @param {Awaited<ReturnType<import('../../src/physics/PhysicsWorld.js').createPhysicsWorld>>} physics
 * @param {{
 *   seed: number,
 *   material: import('three').Material,
 *   waterMaterial: import('three').Material,
 *   viewRadius?: number,
 *   physicsRadius?: number,
 *   collidersPerFrame?: number,
 *   onChunkLoad?: (chunk: { cx: number, cz: number, features: object[] }) => void,
 *   onChunkUnload?: (chunk: { cx: number, cz: number, features: object[] }) => void,
 * }} opts
 */
export const createChunkWorld = (engine, physics, opts) => {
  const { seed, material, cutoutMaterial, glassMaterial, waterMaterial, onChunkLoad, onChunkUnload } = opts;
  const viewRadius = opts.viewRadius ?? 8;
  const physicsRadius = opts.physicsRadius ?? 2;
  const collidersPerFrame = opts.collidersPerFrame ?? 2;
  const workerCount = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));

  /** @type {Map<string, object>} */
  const chunks = new Map();
  /** @type {object[]} */
  const queue = [];
  /** @type {Worker[]} */
  const idle = [];
  /** @type {Worker[]} */
  const workers = [];
  /** @type {{ test: () => boolean, resolve: () => void }[]} */
  const waiters = [];
  let centerX = Infinity;
  let centerZ = Infinity;
  let bodies = 0;
  /** Player edits by owning chunk key, in world coordinates; a chunk is always seed + edits. */
  const edits = new Map();
  const editsAround = (cx, cz) => {
    const list = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const e = edits.get(key(cx + dx, cz + dz));
      if (e) list.push(...e);
    }
    return list;
  };

  const dist2 = (chunk) => {
    const dx = chunk.cx - centerX;
    const dz = chunk.cz - centerZ;
    return dx * dx + dz * dz;
  };

  const notify = () => {
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].test()) {
        waiters[i].resolve();
        waiters.splice(i, 1);
      }
    }
  };

  const buildGeometry = (part) => {
    if (!part.indices.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(part.normals, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(part.uvs, 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(part.colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(part.indices, 1));
    geometry.computeBoundingSphere();
    return geometry;
  };

  const placeMesh = (chunk, geometry, mat, castShadow) => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(chunk.cx * CHUNK, 0, chunk.cz * CHUNK);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    engine.add(mesh);
    return mesh;
  };

  const pump = () => {
    while (idle.length && queue.length) {
      const chunk = queue.shift();
      if (chunk.state !== 'queued' && chunk.state !== 'remesh') continue;
      chunk.state = 'meshing';
      idle.pop().postMessage({ cx: chunk.cx, cz: chunk.cz, seed, edits: editsAround(chunk.cx, chunk.cz) });
    }
  };

  const disposeMeshes = (chunk) => {
    for (const k of ['mesh', 'cutoutMesh', 'glassMesh', 'waterMesh']) {
      if (chunk[k]) {
        engine.remove(chunk[k]);
        chunk[k].geometry.dispose();
        chunk[k] = null;
      }
    }
  };

  const onResult = (worker, data) => {
    idle.push(worker);
    pump();
    const chunk = chunks.get(key(data.cx, data.cz));
    if (!chunk || chunk.state !== 'meshing') return; // unloaded while in flight
    // A remesh: the old meshes and collider go, the new ones take their place.
    const rebuilt = !!chunk.blocks;
    const hadBody = !!chunk.bodyId;
    if (rebuilt) {
      disposeMeshes(chunk);
      removeCollider(chunk);
    }
    chunk.state = 'ready';
    chunk.opaque = data.opaque;
    // An old cached worker sends no data: the chunk still renders, mining just finds nothing in it.
    chunk.blocks = data.blocks ?? null;
    chunk.micro = new Map();
    for (const packed of data.microCells ?? []) chunk.micro.set(packed >>> 8, packed & 255);
    chunk.features = data.features ?? [];
    const solid = buildGeometry(data.opaque);
    if (solid) chunk.mesh = placeMesh(chunk, solid, material, true);
    // Leaves and reeds: two-sided cutouts in their own mesh, walked through, not collided with.
    const cut = data.cutout ? buildGeometry(data.cutout) : null;
    if (cut) chunk.cutoutMesh = placeMesh(chunk, cut, cutoutMaterial ?? material, true);
    // Crystals: glass, transmissive, in their own mesh.
    const gl = data.glass ? buildGeometry(data.glass) : null;
    if (gl) chunk.glassMesh = placeMesh(chunk, gl, glassMaterial ?? material, false);
    const water = buildGeometry(data.water);
    if (water) {
      chunk.waterMesh = placeMesh(chunk, water, waterMaterial, false);
    }
    if (rebuilt && hadBody) addCollider(chunk);
    if (onChunkLoad && chunk.features.length && !rebuilt) onChunkLoad(chunk);
    // Edited while its mesh was being built: the result is already old, so build it again.
    if (chunk.again) {
      chunk.again = false;
      requestRemesh(chunk.cx, chunk.cz);
    }
    notify();
  };

  /** The chunk and padded local block coordinates that hold world (x, z). */
  const locate = (x, z) => {
    const cx = Math.floor(x / CHUNK);
    const cz = Math.floor(z / CHUNK);
    const chunk = chunks.get(key(cx, cz));
    if (!chunk || !chunk.blocks) return null;
    return { chunk, lx: x - cx * CHUNK + PAD, lz: z - cz * CHUNK + PAD };
  };
  const blockAt = (x, y, z) => {
    if (y < 0 || y >= HEIGHT) return B.AIR;
    const l = locate(x, z);
    return l ? l.chunk.blocks[index(l.lx, y, l.lz)] : B.AIR;
  };
  const microAt = (mx, my, mz) => {
    if (my < 0 || my >= MH) return 0;
    const l = locate(mx >> 1, mz >> 1);
    if (!l) return 0;
    const lmx = mx - (l.chunk.cx * CHUNK - PAD) * 2;
    const lmz = mz - (l.chunk.cz * CHUNK - PAD) * 2;
    return l.chunk.micro.get((lmx * MW + lmz) * MH + my) ?? 0;
  };
  const requestRemesh = (cx, cz) => {
    const chunk = chunks.get(key(cx, cz));
    if (chunk?.state === 'meshing') chunk.again = true;
    if (!chunk || chunk.state !== 'ready') return;
    chunk.state = 'remesh';
    queue.unshift(chunk);
    pump();
  };
  /** Write a cell (block or micro, world coordinates), record the edit and remesh the chunks that show it. */
  const setCell = (t, x, y, z, id) => {
    const bx = t === 'b' ? x : x >> 1;
    const bz = t === 'b' ? z : z >> 1;
    const cx = Math.floor(bx / CHUNK);
    const cz = Math.floor(bz / CHUNK);
    const k = key(cx, cz);
    if (!edits.has(k)) edits.set(k, []);
    edits.get(k).push({ t, x, y, z, id });
    const l = locate(bx, bz);
    if (l) {
      if (t === 'b') l.chunk.blocks[index(l.lx, y, l.lz)] = id;
      else {
        const lmx = x - (cx * CHUNK - PAD) * 2;
        const lmz = z - (cz * CHUNK - PAD) * 2;
        const i = (lmx * MW + lmz) * MH + y;
        if (id) l.chunk.micro.set(i, id);
        else l.chunk.micro.delete(i);
      }
    }
    // The owner, and any neighbour whose padding holds this cell.
    const ex = bx - cx * CHUNK;
    const ez = bz - cz * CHUNK;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if ((dx === -1 && ex > 0) || (dx === 1 && ex < CHUNK - 1) || (dz === -1 && ez > 0) || (dz === 1 && ez < CHUNK - 1)) continue;
        requestRemesh(cx + dx, cz + dz);
      }
    }
  };

  // The build stamp on the worker URL (index.php sets it) so a new deploy never pairs a fresh manager with a cached worker.
  const workerUrl = new URL('./worker.js?v=' + (globalThis.NGIN_BUILD ?? '0'), import.meta.url);
  for (let i = 0; i < workerCount; i++) {
    const worker = new Worker(workerUrl, { type: 'module' });
    worker.onmessage = (e) => onResult(worker, e.data);
    worker.onerror = (e) => console.error('chunk worker:', e.message ?? e);
    workers.push(worker);
    idle.push(worker);
  }

  const removeCollider = (chunk) => {
    if (!chunk.bodyId) return;
    physics.removeStatic(chunk.bodyId);
    chunk.bodyId = null;
    bodies--;
  };

  const unload = (chunk) => {
    disposeMeshes(chunk);
    removeCollider(chunk);
    if (onChunkUnload && chunk.features?.length) onChunkUnload(chunk);
    chunk.state = 'dead';
    chunks.delete(key(chunk.cx, chunk.cz));
  };

  const rescan = () => {
    const r2 = viewRadius * viewRadius;
    for (let dz = -viewRadius; dz <= viewRadius; dz++) {
      for (let dx = -viewRadius; dx <= viewRadius; dx++) {
        if (dx * dx + dz * dz > r2) continue;
        const cx = centerX + dx;
        const cz = centerZ + dz;
        const k = key(cx, cz);
        if (chunks.has(k)) continue;
        const chunk = { cx, cz, state: 'queued', mesh: null, cutoutMesh: null, glassMesh: null, waterMesh: null, bodyId: null, opaque: null, blocks: null, micro: null, features: [] };
        chunks.set(k, chunk);
        queue.push(chunk);
      }
    }
    const drop = (viewRadius + 1.5) ** 2;
    for (const chunk of chunks.values()) if (dist2(chunk) > drop) unload(chunk);
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].state !== 'queued' && queue[i].state !== 'remesh') queue.splice(i, 1);
    queue.sort((a, b) => dist2(a) - dist2(b));
    pump();
  };

  const colliderTriangles = (part) => {
    const { indices, positions } = part;
    const tris = new Float32Array(indices.length * 3);
    for (let i = 0; i < indices.length; i++) {
      const p = indices[i] * 3;
      const o = i * 3;
      tris[o] = positions[p];
      tris[o + 1] = positions[p + 1];
      tris[o + 2] = positions[p + 2];
    }
    return tris;
  };

  const addCollider = (chunk) => {
    if (chunk.bodyId || !chunk.opaque || !chunk.opaque.indices.length) return;
    const id = `chunk_${chunk.cx}_${chunk.cz}`;
    physics.addStaticMesh(id, { x: chunk.cx * CHUNK, y: 0, z: chunk.cz * CHUNK }, colliderTriangles(chunk.opaque));
    chunk.bodyId = id;
    bodies++;
  };

  const updateColliders = () => {
    const want = physicsRadius * physicsRadius;
    const keep = (physicsRadius + 1) ** 2;
    let budget = collidersPerFrame;
    for (const chunk of chunks.values()) {
      const d = dist2(chunk);
      if (chunk.bodyId) {
        if (d > keep) removeCollider(chunk);
      } else if (budget > 0 && d <= want && chunk.state === 'ready') {
        addCollider(chunk);
        budget--;
      }
    }
  };

  /** True once the chunk under (x, z) is meshed and, if it has solids, has its collider. */
  const hasGround = (x, z) => {
    const chunk = chunks.get(key(Math.floor(x / CHUNK), Math.floor(z / CHUNK)));
    return !!chunk && chunk.state === 'ready' && (!!chunk.bodyId || !chunk.opaque.indices.length);
  };

  const groundAround = (x, z, radius) => {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (!hasGround(x + dx * CHUNK, z + dz * CHUNK)) return false;
      }
    }
    return true;
  };

  return {
    /** Call every frame with the player position. */
    update(x, z) {
      const cx = Math.floor(x / CHUNK);
      const cz = Math.floor(z / CHUNK);
      if (cx !== centerX || cz !== centerZ) {
        centerX = cx;
        centerZ = cz;
        rescan();
      }
      updateColliders();
      if (waiters.length) notify();
    },

    /**
     * Before the loop runs: centre on (x, z) and resolve once the 3 x 3 chunks
     * around it stand on colliders. Reports (ready, total) while it waits.
     */
    async prime(x, z, onProgress = () => {}) {
      this.update(x, z);
      const total = chunks.size;
      let ready = false;
      waiters.push({ test: () => groundAround(x, z, 1), resolve: () => { ready = true; } });
      while (!ready) {
        await nextFrame();
        this.update(x, z);
        let done = 0;
        for (const chunk of chunks.values()) if (chunk.state === 'ready') done++;
        onProgress(done, total);
      }
    },

    hasGround,
    blockAt,
    microAt,
    setCell,
    /** How many edits the player has made, for the HUD. */
    get editCount() {
      let n = 0;
      for (const list of edits.values()) n += list.length;
      return n;
    },

    stats() {
      let ready = 0;
      for (const chunk of chunks.values()) if (chunk.state === 'ready') ready++;
      return { chunks: chunks.size, ready, pending: chunks.size - ready, bodies };
    },

    dispose() {
      for (const chunk of [...chunks.values()]) unload(chunk);
      for (const worker of workers) worker.terminate();
    },
  };
};
